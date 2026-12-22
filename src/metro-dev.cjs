// The part of the Metro plugin that only `imitor dev` uses (IMITOR_DEV=1). One Metro server bundles the app twice, as
// "ios" and as "android": each device frame asks for the web bundle with ?resolver.imitor=<platform>, which Metro passes
// to the resolver as context.customResolverOptions.imitor. Both bundles share one transform cache.
const fs = require("fs");
const path = require("path");

const DEV_SHIMS = path.join(fs.realpathSync(path.join(__dirname, "shims")), "dev");
const FACADES = {
  "react-native": path.join(DEV_SHIMS, "react-native.js"),
  "expo-status-bar": path.join(DEV_SHIMS, "expo-status-bar.js"),
  "expo-symbols": path.join(DEV_SHIMS, "expo-symbols.js"),
};
// Expo's babel preset turns `import { Platform } from "react-native"` into this deep import of React Native Web.
const RNW_IMPORT = /^react-native-web(?:\/dist\/(?:index|exports\/([A-Za-z]+)))?$/;
const REPLACED = new Set(fs.readdirSync(path.join(DEV_SHIMS, "exports")).map((f) => path.basename(f, ".js")));

function facadeFor(moduleName) {
  if (moduleName === "react-native") return FACADES[moduleName];
  const m = RNW_IMPORT.exec(moduleName);
  if (!m) return null;
  if (!m[1]) return FACADES["react-native"];
  return REPLACED.has(m[1]) ? path.join(DEV_SHIMS, "exports", `${m[1]}.js`) : null;
}
// Libraries that are drawn in JavaScript on every platform and pick their metrics by Platform.OS (header height, title
// alignment). Other libraries keep Platform.OS === "web": they would reach for native modules otherwise.
const PLATFORM_LIBRARIES = /[\\/]node_modules[\\/]@react-navigation[\\/]elements[\\/]/;
const inPackages = (file) => /[\\/]node_modules[\\/]/.test(file);

const variantOf = (context) => {
  const v = context.customResolverOptions && context.customResolverOptions.imitor;
  return v === "ios" || v === "android" ? v : null;
};

/** The `.ios` / `.android` / `.native` sibling of an app file, as the phone's bundler would pick, or null. */
function platformSibling(filePath, variant) {
  const ext = path.extname(filePath);
  const base = filePath.slice(0, -ext.length).replace(/\.(web|ios|android|native)$/, "");
  for (const suffix of [variant, "native"]) {
    for (const e of new Set([ext, ".tsx", ".ts", ".jsx", ".js"])) {
      const candidate = `${base}.${suffix}${e}`;
      if (candidate !== filePath && fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** Resolve for a device frame. `resolve` is the ordinary resolution. Outside a frame's bundle nothing changes. */
function resolveForDevice(context, moduleName, platform, resolve) {
  const variant = platform === "web" ? variantOf(context) : null;
  const origin = context.originModulePath || "";
  if (!variant) return resolve(context, moduleName, platform);
  if (origin.startsWith(DEV_SHIMS)) {
    if (!moduleName.startsWith("@expo/vector-icons")) return resolve(context, moduleName, platform);
    try {
      return resolve(context, moduleName, platform);
    } catch {
      return { type: "empty" }; // optional: symbols are then drawn as labelled boxes
    }
  }
  const app = !inPackages(origin);
  const facade = (app || PLATFORM_LIBRARIES.test(origin)) && facadeFor(moduleName);
  if (facade) return { type: "sourceFile", filePath: facade };
  if (app && moduleName === "expo-status-bar") return { type: "sourceFile", filePath: FACADES[moduleName] };
  if (app && moduleName === "expo-symbols" && variant === "ios") return { type: "sourceFile", filePath: FACADES[moduleName] };
  if (!app) return resolve(context, moduleName, platform);
  let found;
  try {
    found = resolve(context, moduleName, platform);
  } catch (error) {
    // The app may only have .ios and .android files for this module, which the web resolution does not see.
    try {
      found = resolve(context, moduleName, variant);
    } catch {
      throw error;
    }
  }
  if (found.type !== "sourceFile" || inPackages(found.filePath) || !path.isAbsolute(found.filePath)) return found;
  const sibling = platformSibling(found.filePath, variant);
  return sibling ? { type: "sourceFile", filePath: sibling } : found;
}

/** Route every file through src/dev-transformer.cjs, which hands over to the app's own transformer. */
function devTransformer(config) {
  const upstream = config.transformer && config.transformer.babelTransformerPath;
  if (!upstream) return config.transformer;
  process.env.IMITOR_BABEL_TRANSFORMER = upstream; // the transform workers inherit it
  return { ...config.transformer, babelTransformerPath: path.join(__dirname, "dev-transformer.cjs") };
}

module.exports = { resolveForDevice, devTransformer, platformSibling };
