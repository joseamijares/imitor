// Whether a package can run in a web build, judged from its files. CommonJS, because the Metro plugin loads it too.
const fs = require("fs");
const path = require("path");

const read = (file) => {
  try { return fs.readFileSync(file, "utf8"); } catch { return null; }
};
const readJson = (file) => {
  try { return JSON.parse(read(file)); } catch { return null; }
};

function walkFiles(dir, acc = [], depth = 0) {
  if (depth > 5) return acc;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {}
  for (const e of entries) {
    if (e.name === "node_modules" || e.name.startsWith(".") || ["ios", "android", "__tests__", "__mocks__"].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, acc, depth + 1);
    else acc.push(full);
  }
  return acc;
}

/** What a package folder says about web support: { native, webSignal, nativeLoad }. */
function inspectPackage(dir) {
  const native = ["ios", "android"].filter((d) => fs.existsSync(path.join(dir, d)));
  const pkg = readJson(path.join(dir, "package.json")) || {};
  const files = walkFiles(dir).map((f) => path.relative(dir, f));
  const set = new Set(files);
  let webSignal = null;
  if (pkg.browser) webSignal = "a browser field";
  if (!webSignal && (readJson(path.join(dir, "expo-module.config.json"))?.platforms || []).includes("web")) webSignal = "web in expo-module.config.json";
  if (!webSignal) {
    const web = files.find((f) => /\.web\.[cm]?[jt]sx?$/.test(f) && !f.endsWith(".d.ts"));
    if (web) webSignal = web;
  }
  if (!webSignal) {
    for (const f of files) {
      const m = /^(.*)\.(native|ios|android)\.([cm]?[jt]sx?)$/.exec(f);
      if (m && !f.endsWith(".d.ts") && ["js", "ts", "tsx", "jsx"].some((x) => set.has(`${m[1]}.${x}`))) {
        webSignal = `${m[1]}.${m[3]} next to ${path.basename(f)}`;
        break;
      }
    }
  }
  // A native module loaded at import time, outside a try block, throws on web.
  let nativeLoad = null;
  if (!webSignal) {
    for (const f of files.filter((x) => /\.[cm]?[jt]sx?$/.test(x) && !/\.d\.ts$|\.test\.|\.spec\./.test(x))) {
      const src = read(path.join(dir, f)) || "";
      const re = /\b(requireNativeModule|requireNativeViewManager|requireNativeView|TurboModuleRegistry\.getEnforcing)\s*\(/g;
      for (let m; (m = re.exec(src)); ) {
        const before = src.slice(Math.max(0, m.index - 300), m.index);
        const tryAt = before.lastIndexOf("try");
        if (tryAt >= 0 && !before.slice(tryAt).includes("catch")) continue;
        nativeLoad = `${m[1]} in ${f}`;
        break;
      }
      if (nativeLoad) break;
    }
  }
  return { native, webSignal, nativeLoad };
}

const KNOWN = readJson(path.join(__dirname, "standins.json")).packages;
const checked = new Map();
/** Whether package `name`, installed in `dir`, only works with its native code. */
function needsNative(name, dir) {
  if (Object.hasOwn(KNOWN, name)) return KNOWN[name].kind !== "none";
  if (!checked.has(dir)) {
    const info = inspectPackage(dir);
    checked.set(dir, info.native.length > 0 && !info.webSignal);
  }
  return checked.get(dir);
}

module.exports = { inspectPackage, needsNative };
