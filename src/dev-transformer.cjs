// Metro's babel transformer under `imitor dev`: small source rewrites, then the app's own transformer (its path is in
// IMITOR_BABEL_TRANSFORMER, set by src/metro-dev.cjs). The rewrites read values at run time, so both device frames share
// one cached transform of every file.
const fs = require("fs");

const upstream = () => require(process.env.IMITOR_BABEL_TRANSFORMER);
const FONT = "var(--imitor-system-font)";

// Expo Router's own checks for the platform, in the parts a frame draws as the phone does.
const ROUTER_PARTS = /[\\/]expo-router[\\/]build[\\/](?:SafeAreaProvider\.js$|native-tabs[\\/]|react-navigation[\\/]elements[\\/])/;
const UNISTYLES_WEB = /[\\/]react-native-unistyles[\\/](?:src|lib[\\/]\w+)[\\/]web[\\/](runtime|listener)\.\w+$/;
const EXPO_OS = /(?<!["'`])\bprocess\.env\.EXPO_OS\b(?!["'`])/g; // not the name in quotes

function rewrite(src, filename) {
  let out = src;
  if ((!/(^|[\\/])node_modules[\\/]/.test(filename) || ROUTER_PARTS.test(filename)) && out.includes("process.env.EXPO_OS")) {
    out = out.replace(EXPO_OS, "globalThis.__imitorOS");
  }
  // Unistyles answers zero for the insets on the web, and only announces a new window size.
  const unistyles = UNISTYLES_WEB.exec(filename);
  if (unistyles && unistyles[1] === "runtime") {
    out = out.replace(/(get insets\(\)\s*\{\s*return )(\{[^{}]*\})/, "$1(globalThis.__imitorDevice ? globalThis.__imitorDevice.unistylesInsets() : $2)");
  } else if (unistyles) {
    out = out.replace(/(['"]resize['"],\s*\(\)\s*=>\s*)this\.emitChange\(([\w.]*)Dimensions\)/, "$1[$2Dimensions, $2Insets, $2Ime].forEach((d) => this.emitChange(d))");
  }
  // A page cannot set env(safe-area-inset-*), so the insets are read from custom properties the frame sets instead.
  // React Native Web and react-native-safe-area-context join the function name and the argument at run time.
  if (out.includes("safe-area-inset-")) {
    out = out
      .replace(/\benv\(\s*safe-area-inset-/g, "var(--imitor-safe-area-inset-")
      .replace(/(['"`])env\1/g, "$1var$1")
      .replace(/(?<!imitor-)(?<!constant\()safe-area-inset-/g, "--imitor-safe-area-inset-");
  }
  if (out.includes("-apple-system,BlinkMacSystemFont")) out = out.replace(/-apple-system,BlinkMacSystemFont/g, `${FONT},-apple-system,BlinkMacSystemFont`);
  if (out.includes("'system-ui, ")) out = out.replace(/'system-ui, /g, `'${FONT}, system-ui, `);
  return out;
}

module.exports = {
  rewrite,
  transform: (args) => upstream().transform({ ...args, src: rewrite(args.src, args.filename) }),
  getCacheKey: (...args) => {
    const inner = upstream();
    return `${fs.readFileSync(__filename, "utf8")}\0${process.env.IMITOR_BABEL_TRANSFORMER}\0${inner.getCacheKey ? inner.getCacheKey(...args) : ""}`;
  },
};
