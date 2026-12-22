// `imitor dev`: the app as you edit it, in an iPhone frame and an Android frame, updated by Fast Refresh.
//
// One Metro server (the app's own `expo start`) bundles the app. In front of it sits one small proxy per platform, so
// each frame has its own origin and therefore its own storage, as two phones would. A proxy asks Metro for its platform's
// bundle (src/metro-dev.cjs) and puts src/dev/frame.js ahead of the app's scripts. A third server has the page with the
// frames. All of them bind to 127.0.0.1.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootKinds, bootSources, patchHtml } from "./build.mjs";
import { DEVICES, fidelityOf, loadConfig, NOT_COVERED_DEV } from "./config.mjs";
import { flowSetup, preludeSource } from "./state.mjs";

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const DEV_DIR = here("./dev");
export const PLATFORMS = ["ios", "android"];
const PREFIX = "/__imitor_dev/";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wasm": "application/wasm", ".svg": "image/svg+xml" };

/** Metro's transform workers to start: each holds a few hundred MB, so a small Mac gets one. */
export const workersFor = (totalBytes, cpus) => (totalBytes <= 9 * 1024 ** 3 ? 1 : Math.min(totalBytes <= 17 * 1024 ** 3 ? 2 : 4, Math.max(1, cpus - 1)));

/**
 * What to ask Metro for: this platform's bundle, and this platform's image at 3x (back-icon@3x.ios.png for back-icon.png),
 * which Metro answers with the closest file there is. Other addresses come back unchanged.
 */
export function metroUrl(url, platform) {
  if (/^\/assets\/?\?/.test(url) && /[?&]unstable_path=/.test(url) && !/[?&]platform=/.test(url)) {
    return `${url.replace(/([?&]unstable_path=[^&@]*(?:%40[^&@]*)*)\.(png|jpe?g|webp)(?=[&?]|$)/i, "$1@3x.$2")}&platform=${platform}`;
  }
  if (!/\.(bundle|map)(\?|$)/.test(url) || /[?&]resolver\.imitor=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}resolver.imitor=${platform}`;
}

/**
 * Expo's page made into one a frame can load: no server-rendered markup (it was rendered as "web", so it would not match
 * the platform's bundle), the platform's bundle, `head` first in <head>, and the boot libraries before the app.
 */
export function devPage(html, { platform, head, boot = [] }) {
  const isApp = (src) => /\.bundle(\?|$)/.test(src);
  let out = html
    .replace(/(<script\b[^>]*\bsrc=")([^"]+)("[^>]*>)/g, (tag, a, src, b) => (isApp(src) ? a + metroUrl(src.replace(/&amp;/g, "&"), platform) + b : tag))
    .replace(/<script\b[^>]*>[^<]*__EXPO_ROUTER_HYDRATE__[^<]*<\/script>/g, "")
    .replace(/(<style id="react-native-stylesheet">)[\s\S]*?(<\/style>)/, "$1$2");
  const start = /<div id="root"[^>]*>/.exec(out);
  const firstScript = start && out.slice(start.index).search(/<script\b[^>]*\bsrc="[^"]*\.bundle/);
  if (start && firstScript > 0) out = `${out.slice(0, start.index + start[0].length)}</div>${out.slice(start.index + firstScript)}`;
  out = patchHtml(out, { boot, appScript: isApp, media: false });
  return /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (m) => m + head) : head + out;
}

const listen = (server, port = 0) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });
const closer = (server, sockets = new Set()) => () => new Promise((done) => { for (const s of sockets) s.destroy(); server.closeAllConnections?.(); server.close(() => done()); });

function sendFile(res, file) {
  const type = TYPES[path.extname(file)] || "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  fs.createReadStream(file).pipe(res);
}

/**
 * One platform's origin. `metro` is { host, port }; `parents()` the page's origins; `files` extra files by path. Expo
 * trusts its own origin, and the proxy presents requests to it as such, so the proxy itself turns away any request that
 * was not addressed to it by a local name or that another site's page sent.
 */
export async function startFrameServer({ platform, metro, parents, insets, prelude = "", boot = [], files = {} }) {
  let page = null; // Expo's page is the same for every route, so its server rendering runs once
  let own = [];
  const allowed = (req) => own.includes(`http://${req.headers.host}`) && (!req.headers.origin || own.includes(req.headers.origin));
  const target = `http://${metro.host}:${metro.port}`;
  const headersFor = (req) => ({ ...req.headers, host: `${metro.host}:${metro.port}`, ...(req.headers.origin ? { origin: target } : {}), ...(req.headers.referer ? { referer: `${target}/` } : {}) });
  const head = () => {
    const config = JSON.stringify({ platform, parents: parents(), insets }).replace(/</g, "\\u003c");
    return `<script>window.__imitorDev=${config}</script><script src="${PREFIX}frame.js"></script>${prelude ? `<script>${prelude}</script>` : ""}`;
  };
  const fail = (res, error) => (res.headersSent ? res.destroy() : res.writeHead(502, { "content-type": "text/plain; charset=utf-8" }).end(`Metro did not answer: ${error.message}`));

  async function sendPage(res) {
    if (!page) {
      const answer = await fetch(`${target}/`, { headers: { accept: "text/html" } });
      const html = await answer.text();
      if (!answer.ok || !/\.bundle\?/.test(html)) {
        // Expo's own error page says what is wrong with the app.
        res.writeHead(answer.status, { "content-type": TYPES[".html"], "cache-control": "no-store" });
        return res.end(html);
      }
      page = html;
    }
    res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-store" });
    res.end(devPage(page, { platform, head: head(), boot }));
  }

  const server = http.createServer((req, res) => {
    if (!allowed(req)) return res.writeHead(403).end("forbidden");
    const route = req.url.split("?")[0];
    if (files[route]) return sendFile(res, files[route]);
    const dest = req.headers["sec-fetch-dest"];
    if (req.method === "GET" && (dest ? dest === "iframe" || dest === "document" : /text\/html/.test(req.headers.accept || "")) && !/\.bundle$/.test(route)) {
      return sendPage(res).catch((error) => fail(res, error));
    }
    const out = http.request({ host: metro.host, port: metro.port, method: req.method, path: metroUrl(req.url, platform), headers: headersFor(req) }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    });
    out.on("error", (error) => fail(res, error));
    res.on("close", () => out.destroy());
    req.pipe(out);
  });
  // Fast Refresh and Expo's messages are WebSockets.
  const sockets = new Set();
  server.on("upgrade", (req, socket, first) => {
    if (!allowed(req)) return socket.destroy();
    const upstream = net.connect(metro.port, metro.host, () => {
      const lines = Object.entries(headersFor(req)).flatMap(([k, v]) => [].concat(v).map((x) => `${k}: ${x}`));
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
      upstream.write(first);
      upstream.pipe(socket).pipe(upstream);
    });
    for (const [a, b] of [[socket, upstream], [upstream, socket]]) {
      sockets.add(a);
      a.on("error", () => b.destroy());
      a.on("close", () => { sockets.delete(a); b.destroy(); });
    }
  });
  const port = await listen(server);
  own = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  return { platform, url: own[0], port, close: closer(server, sockets) };
}

/** Resident memory of `pid` and everything it started, in bytes, or null where `ps` is missing. */
export function treeMemory(pid) {
  return new Promise((resolve) => {
    execFile("ps", ["-axo", "pid=,ppid=,rss="], (error, stdout) => {
      if (error) return resolve(null);
      const rows = stdout.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
      const family = new Set([pid]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const [p, parent] of rows) if (family.has(parent) && !family.has(p)) grew = Boolean(family.add(p));
      }
      resolve(rows.filter(([p]) => family.has(p)).reduce((sum, r) => sum + r[2] * 1024, 0));
    });
  });
}

async function freePort() {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((done) => probe.close(done));
  return port;
}

/** Start the app's Expo dev server. Resolves once it answers. */
async function startMetro(root, { workers, log }) {
  let cli;
  try {
    cli = createRequire(path.join(root, "package.json")).resolve("expo/bin/cli");
  } catch {
    throw new Error("expo is not installed in this folder. Run imitor dev in an Expo app, after npm install.");
  }
  const port = await freePort();
  const env = { ...process.env, IMITOR: "1", IMITOR_DEV: "1", EXPO_NO_TELEMETRY: "1", BROWSER: "none" };
  delete env.CI; // Metro does not watch files when CI is set
  const child = spawn(process.execPath, ["--require", here("./dev-expo.cjs"), cli, "start", "--localhost", "--port", String(port), "--max-workers", String(workers)], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let tail = "";
  const read = (chunk) => {
    const text = String(chunk);
    tail = (tail + text).slice(-4000);
    for (const line of text.split("\n")) if (line.trim() && !/[░▓]/.test(line)) log(line);
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  const until = Date.now() + 90000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`expo start stopped (exit ${child.exitCode}):\n${tail.trim()}`);
    const up = await fetch(`http://localhost:${port}/status`).then((r) => r.ok, () => false);
    if (up) break;
    if (Date.now() > until) { child.kill(); throw new Error(`expo start did not answer within 90 s:\n${tail.trim()}`); }
    await new Promise((ok) => setTimeout(ok, 200));
  }
  return { host: "localhost", port, pid: child.pid, child, close: () => new Promise((done) => { if (child.exitCode !== null) return done(); child.once("exit", done); child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 4000).unref(); }) };
}

/** The devices a platform's frame can be, the configured ones first. */
export function devicesFor(config, platform) {
  const known = Object.entries(DEVICES).map(([name, d]) => ({ name, ...d }));
  const all = [...config.devices, ...known.filter((d) => !config.devices.some((c) => c.name === d.name))];
  return all.filter((d) => (d.platform || "ios") === platform).map((d) => ({ name: d.name, width: d.width, height: d.height, insets: d.insets || { top: 0, bottom: 0 }, cutout: d.cutout || null }));
}

/** Where a running `imitor dev` for this app is, or null. */
export function runningDev(root, config = loadConfig(root)) {
  try {
    const info = JSON.parse(fs.readFileSync(path.resolve(root, config.out, "dev.json"), "utf8"));
    process.kill(info.pid, 0);
    return info;
  } catch {
    return null;
  }
}

/**
 * Start everything. `metro` replaces the app's Expo server (the tests use a small one). Returns
 * { url, frames: { ios, android }, close }.
 */
export async function startDev(root, { port = 4180, workers = workersFor(os.totalmem(), os.cpus().length), log = () => {}, metro: given = null } = {}) {
  const config = loadConfig(root);
  const boot = bootKinds(config.shims);
  const files = { [`${PREFIX}frame.js`]: path.join(DEV_DIR, "frame.js") };
  for (const f of fs.readdirSync(path.join(DEV_DIR, "fonts"))) files[`${PREFIX}fonts/${f}`] = path.join(DEV_DIR, "fonts", f);
  for (const [name, file] of Object.entries(bootSources(root, boot))) files[`/_imitor/${name}`] = file;
  // The app starts from the config's top-level state and seed, as a screenshot without a flow does.
  // A browser that `imitor screenshot --dev` drives has set its flow's state already; that one stands.
  const prelude = `if(!(window.__imitor&&"flow" in window.__imitor)){${preludeSource({ dev: flowSetup(config.defaults) }, { pick: "dev" })}}`;

  const closing = [];
  const close = async () => { await Promise.all(closing.splice(0).map((c) => c())); };
  try {
    let origins = [];
    let info = null;
    let name = path.basename(root);
    try { name = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).name || name; } catch {}
    let metro = null;
    const server = http.createServer(async (req, res) => {
      if (!origins.includes(`http://${req.headers.host}`)) return res.writeHead(403).end("forbidden");
      if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
      const route = req.url.split("?")[0];
      const send = (value) => res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
      if (route === "/api/dev") return send(info);
      if (route === "/api/memory") return send({ metro: metro.pid ? await treeMemory(metro.pid) : null });
      const page = { "/": "dev/index.html", "/dev.js": "dev/dev.js", "/dev.css": "dev/dev.css", "/app.css": "app/app.css", "/icon.svg": "app/assets/imitor-icon-32.svg" }[route];
      return page ? sendFile(res, here(`./${page}`)) : res.writeHead(404).end("not found");
    });
    const actual = await listen(server, port); // first, so a port in use is known before Metro starts
    closing.push(closer(server));
    origins = [`http://127.0.0.1:${actual}`, `http://localhost:${actual}`];
    metro = given || (await startMetro(root, { workers, log }));
    if (metro.close) closing.push(metro.close);
    const frames = {};
    for (const platform of PLATFORMS) {
      frames[platform] = await startFrameServer({ platform, metro, parents: () => origins, insets: devicesFor(config, platform)[0].insets, prelude, boot, files });
      closing.push(frames[platform].close);
    }
    info = {
      name,
      schemes: config.schemes,
      platforms: PLATFORMS.map((platform) => ({ platform, url: frames[platform].url, devices: devicesFor(config, platform) })),
      standIns: Object.entries(config.shims).filter(([, kind]) => fidelityOf(kind) !== "genuine").map(([module, kind]) => ({ module, kind })),
      notCovered: NOT_COVERED_DEV,
    };
    const record = path.resolve(root, config.out, "dev.json");
    fs.mkdirSync(path.dirname(record), { recursive: true });
    fs.writeFileSync(record, JSON.stringify({ pid: process.pid, url: origins[0], ios: frames.ios.url, android: frames.android.url }));
    closing.push(async () => fs.rmSync(record, { force: true }));
    return { url: origins[0], frames: { ios: frames.ios.url, android: frames.android.url }, metro, close };
  } catch (error) {
    await close();
    throw error;
  }
}
