// Metro's babel transformer under `imitor dev`: small source rewrites, then the app's own transformer (its path is in
// IMITOR_BABEL_TRANSFORMER, set by src/metro-dev.cjs). The rewrites read values at run time, so both device frames share
// one cached transform of every file.
const fs = require("fs");

const upstream = () => require(process.env.IMITOR_BABEL_TRANSFORMER);
const FONT = "var(--imitor-system-font)";

function rewrite(src, filename) {
  let out = src;
  if (!/(^|[\\/])node_modules[\\/]/.test(filename) && out.includes("process.env.EXPO_OS")) {
    out = out.replace(/\bprocess\.env\.EXPO_OS\b/g, '(globalThis.__imitorOS||"web")');
  }
  // A page cannot set env(safe-area-inset-*), so the insets are read from custom properties the frame sets instead.
  // React Native Web and react-native-safe-area-context join the function name and the argument at run time.
  if (out.includes("safe-area-inset-")) {
    out = out
      .replace(/\benv\(\s*safe-area-inset-/g, "var(--imitor-safe-area-inset-")
      .replace(/(['"`])env\1/g, "$1var$1")
      .replace(/(?<!imitor-)(?<!constant\()safe-area-inset-/g, "--imitor-safe-area-inset-");
  }
  // The system font stacks of React Native Web and React Navigation.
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
