// Loaded into the `expo start` that `imitor dev` runs, before Expo's own code. Where a part of it finds nothing to change,
// `imitor dev` still works, only heavier.
const fs = require("fs");
const net = require("net");
const path = require("path");
const { createRequire } = require("module");

globalThis.__imitorOS = "web"; // what src/dev-transformer.cjs makes of EXPO_OS, for pages an app with "server" output renders here

// `expo start --localhost` only changes the address it prints: some versions still listen on every network interface,
// where anyone on the same network could read the app's source.
const ANY = new Set([undefined, null, "", "::", "0.0.0.0"]);
const isPort = (value) => typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value));
const { listen } = net.Server.prototype;
net.Server.prototype.listen = function (...args) {
  const [first] = args;
  if (first && typeof first === "object" && isPort(first.port) && ANY.has(first.host)) args[0] = { ...first, host: "127.0.0.1" };
  else if (isPort(first) && args.length > 1 && ANY.has(args[1])) args[1] = "127.0.0.1";
  else if (isPort(first) && typeof args[1] !== "string") args.splice(1, 0, "127.0.0.1"); // (port), (port, callback) or (port, backlog)
  return listen.apply(this, args);
};

// Expo bundles an app with "web": { "output": "static" } or "server" a second time for Node and renders every page on the
// server. A phone does neither, and the frames drop that markup, so Expo is told "single": about half the bundling and
// memory. "server" stays where the app needs it, for its API routes, middleware or data loaders.
const SERVER_FILE = /^\+middleware\.[jt]sx?$|\+api\.[jt]sx?$/;
const LOADER = /\bexport\s+(?:const|(?:async\s+)?function)\s+loader\b|\bexport\s*\{[^}]*\bloader\b[^}]*\}|\bexport\s*\*\s*from\b|\buseLoaderData\b/;
function hasServerCode(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).some((e) => {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) return hasServerCode(file);
    return SERVER_FILE.test(e.name) || (/\.[jt]sx?$/.test(e.name) && LOADER.test(fs.readFileSync(file, "utf8")));
  });
}
function needsServer(root, exp) {
  const router = (exp.extra && exp.extra.router) || {};
  const src = path.join(root, "src", "app");
  const routes = router.root ? path.resolve(root, router.root) : fs.existsSync(src) ? src : path.join(root, "app");
  if (!fs.existsSync(routes)) return false;
  try {
    return hasServerCode(routes);
  } catch {
    return true; // unreadable, or changed meanwhile: only a slower start
  }
}

try {
  const fromApp = createRequire(path.join(process.cwd(), "package.json"));
  const fromExpo = createRequire(fromApp.resolve("expo/bin/cli"));
  const config = fromExpo("@expo/config");
  const { getConfig } = config;
  let server; // asked once: Expo's server keeps the output it started with
  const forFrames = (...args) => {
    const found = getConfig(...args);
    const output = found.exp && found.exp.web && found.exp.web.output;
    if (output === "server" && server === undefined) server = needsServer(process.cwd(), found.exp);
    if (output === "static" || (output === "server" && !server)) found.exp.web = { ...found.exp.web, output: "single" };
    return found;
  };
  // A copy in the module's place, because its own getConfig can be a getter that does not allow a new definition.
  require.cache[fromExpo.resolve("@expo/config")].exports = Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(config), getConfig: { enumerable: true, value: forFrames } });
} catch (error) {
  console.warn(`Imitor could not turn off Expo's server rendering, so the first start is slower: ${error.message}`);
}
