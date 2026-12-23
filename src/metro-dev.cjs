// The part of the Metro plugin that only `imitor dev` uses (IMITOR_DEV=1). One Metro server bundles the app twice, as
// "ios" and as "android": each device frame asks for the web bundle with ?resolver.imitor=<platform>, which Metro passes
// to the resolver as context.customResolverOptions.imitor. Both bundles share one transform cache.
const fs = require("fs");
const path = require("path");
const { needsNative } = require("./web-support.cjs");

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
// alignment). Other libraries keep Platform.OS === "web": they would reach for native modules otherwise. Recent Expo
// Router versions carry their own copy of the headers.
const PLATFORM_LIBRARIES = /[\\/]node_modules[\\/](?:@react-navigation[\\/]elements|expo-router[\\/]build[\\/]react-navigation[\\/]elements)[\\/]/;
const NATIVE_TABS = /[\\/]node_modules[\\/]expo-router[\\/]build[\\/]native-tabs[\\/]/;
const EXPO_FONT = /[\\/]node_modules[\\/]expo-font[\\/]/;
const inPackages = (file) => /[\\/]node_modules[\\/]/.test(file);

const variantOf = (context) => {
  const v = context.customResolverOptions && context.customResolverOptions.imitor;
  return v === "ios" || v === "android" ? v : null;
};

/**
 * The file a phone's bundler would pick instead of `filePath`, which the web resolution found for `moduleName`, in
 * Metro's order: for each extension the platform's file, the .native one, then the plain one. Null for no other file.
 */
function phoneFile(filePath, moduleName, variant, sourceExts = ["ts", "tsx", "js", "jsx"]) {
  const ext = path.extname(filePath);
  const named = path.basename(moduleName);
  // The import names this very file (./theme.css, ./map.web), so a phone gets it too.
  if (/\.(web|ios|android|native)$/.test(named) || named === path.basename(filePath) || !sourceExts.includes(ext.slice(1))) return null;
  const base = filePath.slice(0, -ext.length).replace(/\.web$/, "");
  for (const e of sourceExts) {
    for (const suffix of [`.${variant}`, ".native", ""]) {
      const candidate = `${base}${suffix}.${e}`;
      if (candidate === filePath) return null;
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

const IMPORT = /(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*["']([^"'\n]+)["']/g;
const NATIVE_CALL = /\b(requireNativeModule|requireOptionalNativeModule|requireNativeView|requireNativeViewManager|requireNativeComponent|codegenNativeComponent|TurboModuleRegistry)\b/;
/** What stops `file` from running in a browser: a native package it imports that has no stand-in, or a native call. */
function nativeNeed(context, file, resolve, hasStandIn) {
  const source = fs.readFileSync(file, "utf8").replace(/\b(?:import|export)\s+type\b[^;"']*["'][^"'\n]+["']/g, "");
  const call = NATIVE_CALL.exec(source);
  if (call) return call[1];
  for (const [, name] of source.matchAll(IMPORT)) {
    if (/^[.#/]/.test(name) || facadeFor(name) || hasStandIn(name)) continue;
    const pkg = name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");
    let found;
    try {
      found = resolve({ ...context, originModulePath: file }, name, "web");
    } catch {
      return name;
    }
    const at = found.filePath ? found.filePath.lastIndexOf(path.join("node_modules", pkg) + path.sep) : -1;
    if (at >= 0 && needsNative(pkg, found.filePath.slice(0, at + path.join("node_modules", pkg).length))) return name;
  }
  return null;
}

const told = new Set();
function tell(message) {
  if (!told.has(message)) console.warn(message);
  told.add(message);
}

/**
 * Resolve for a device frame. `resolve` is the ordinary resolution and `hasStandIn(name)` whether imitor.config.json
 * replaces that module. Outside a frame's bundle nothing changes.
 */
function resolveForDevice(context, moduleName, platform, resolve, hasStandIn = () => false) {
  const variant = platform === "web" ? variantOf(context) : null;
  const origin = context.originModulePath || "";
  if (!variant) return resolve(context, moduleName, platform);
  if (origin.startsWith(DEV_SHIMS)) {
    if (!/^(@expo\/vector-icons|expo-symbols)/.test(moduleName)) return resolve(context, moduleName, platform);
    try {
      return resolve(context, moduleName, platform);
    } catch {
      return { type: "empty" }; // optional: symbols are then drawn another way
    }
  }
  const app = !inPackages(origin);
  const facade = (app || PLATFORM_LIBRARIES.test(origin)) && facadeFor(moduleName);
  if (facade) return { type: "sourceFile", filePath: facade };
  if (app && moduleName === "expo-status-bar") return { type: "sourceFile", filePath: FACADES[moduleName] };
  if (app && moduleName === "expo-symbols" && variant === "ios") return { type: "sourceFile", filePath: FACADES[moduleName] };
  if (NATIVE_TABS.test(origin)) {
    if (moduleName === "./NativeTabsView") return { type: "sourceFile", filePath: path.join(DEV_SHIMS, "native-tabs-view.js") };
    if (/IconConverter$/.test(moduleName)) {
      const converter = path.join(path.dirname(origin), `${moduleName}.${variant}.js`);
      if (fs.existsSync(converter)) return { type: "sourceFile", filePath: converter };
    }
  }
  if (EXPO_FONT.test(origin) && moduleName === "./ExpoFontUtils") return { type: "sourceFile", filePath: path.join(DEV_SHIMS, "expo-font-utils.js") };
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
  const file = phoneFile(found.filePath, moduleName, variant, context.sourceExts);
  if (!file) return found;
  // An app often has a .web file because the phone's one cannot run in a browser.
  if (/\.web\.\w+$/.test(found.filePath)) {
    const need = nativeNeed(context, file, resolve, hasStandIn);
    if (need) {
      tell(`Imitor shows ${path.basename(found.filePath)} instead of ${path.basename(file)}, which needs ${need} (native code). A stand-in for it in imitor.config.json changes that.`);
      return found;
    }
  }
  return { type: "sourceFile", filePath: file };
}

function devTransformer(config) {
  const upstream = config.transformer && config.transformer.babelTransformerPath;
  if (!upstream) return config.transformer;
  process.env.IMITOR_BABEL_TRANSFORMER = upstream; // the transform workers inherit it
  return { ...config.transformer, babelTransformerPath: path.join(__dirname, "dev-transformer.cjs") };
}

module.exports = { resolveForDevice, devTransformer };
