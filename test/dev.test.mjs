import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { screenshot } from "../src/agent.mjs";
import { devPage, metroUrl, runningDev, startDev, workersFor } from "../src/dev.mjs";

const require = createRequire(import.meta.url);
const { resolveForDevice } = require("../src/metro-dev.cjs");
const { rewrite } = require("../src/dev-transformer.cjs");
let hasPlaywright = true;
try { require("playwright"); } catch { hasPlaywright = false; }

const ENTRY = "/entry.bundle?platform=web&dev=true";
const HTML = `<!DOCTYPE html><html><head><style id="react-native-stylesheet">.a{color:red}</style><script type="module">globalThis.__EXPO_ROUTER_HYDRATE__=true;</script></head><body><div id="root"><div>rendered as web</div></div><script src="${ENTRY}" defer></script></body></html>`;

/** An app folder and a stand-in for its Metro server, which records what it was asked. */
async function fixture(t, { bundle = "" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "imitor-dev-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fernwood" }));
  fs.writeFileSync(path.join(root, "imitor.config.json"), JSON.stringify({ settleMs: 0, state: "signed-in", devices: ["pixel-9"], schemes: ["light"] }));
  const asked = [];
  const metro = http.createServer((req, res) => {
    asked.push({ url: req.url, host: req.headers.host, origin: req.headers.origin });
    if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(HTML);
    res.writeHead(200, { "content-type": "text/javascript" }).end(bundle);
  });
  metro.on("upgrade", (req, socket) => {
    asked.push({ url: req.url, host: req.headers.host, origin: req.headers.origin, upgrade: true });
    socket.on("error", () => {});
    socket.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\nhello");
  });
  await new Promise((ok) => metro.listen(0, "127.0.0.1", ok));
  const port = metro.address().port;
  const dev = await startDev(root, { port: 0, metro: { host: "127.0.0.1", port } });
  t.after(async () => {
    await dev.close();
    metro.closeAllConnections();
    metro.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, dev, asked, metroHost: `127.0.0.1:${port}` };
}

test("metroUrl: asks for the platform's bundle and images once, and leaves other addresses alone", () => {
  assert.equal(metroUrl(ENTRY, "ios"), `${ENTRY}&resolver.imitor=ios`);
  assert.equal(metroUrl(`${ENTRY}&resolver.imitor=ios`, "ios"), `${ENTRY}&resolver.imitor=ios`);
  assert.equal(metroUrl("/entry.map", "android"), "/entry.map?resolver.imitor=android");
  assert.equal(metroUrl("/assets/?unstable_path=.%2Fnode_modules%2F%40react-navigation%2Fassets/back.png", "ios"), "/assets/?unstable_path=.%2Fnode_modules%2F%40react-navigation%2Fassets/back@3x.png&platform=ios");
  assert.equal(metroUrl("/assets/?unstable_path=.%2Fa.ttf", "ios"), "/assets/?unstable_path=.%2Fa.ttf&platform=ios");
  assert.equal(metroUrl("/symbolicate", "ios"), "/symbolicate");
});

test("devPage: the platform's bundle, no server-rendered markup, our head first, and boot libraries before the app", () => {
  const page = devPage(HTML, { platform: "ios", head: "<script>first</script>" });
  assert.match(page, /<head><script>first<\/script>/);
  assert.ok(page.includes(`src="${ENTRY}&resolver.imitor=ios"`));
  assert.ok(page.includes('<div id="root"></div>'));
  assert.doesNotMatch(page, /HYDRATE|rendered as web|color:red/);
  const booted = devPage(HTML, { platform: "ios", head: "", boot: ["sqljs"] });
  assert.doesNotMatch(booted, /<script src="\/entry/, "the app waits for the boot loader");
  assert.ok(booted.includes(`["${ENTRY}&resolver.imitor=ios"]`));
});

test("workersFor: one worker on 8 GB, two on 16 GB, never more than the processors allow", () => {
  const GB = 1024 ** 3;
  assert.equal(workersFor(8 * GB, 8), 1);
  assert.equal(workersFor(16 * GB, 8), 2);
  assert.equal(workersFor(64 * GB, 12), 4);
  assert.equal(workersFor(64 * GB, 1), 1);
});

test("rewrite: EXPO_OS in the app only; safe areas and system fonts everywhere", () => {
  const src = 'if (process.env.EXPO_OS === "ios") {}';
  assert.match(rewrite(src, "app/a.tsx"), /globalThis\.__imitorOS === "ios"/);
  assert.doesNotThrow(() => new Function(rewrite('const label = "process.env.EXPO_OS";', "app/a.tsx")));
  assert.equal(rewrite(src, "node_modules/expo-router/a.js"), src);
  assert.equal(rewrite(src, "/x/node_modules/expo-router/a.js"), src);
  assert.equal(rewrite("'env(safe-area-inset-top, 4px)'", "app/a.tsx"), "'var(--imitor-safe-area-inset-top, 4px)'");
  const rnw = "supports('top: constant(safe-area-inset-top)')) return 'constant'; return 'env'; } x = fn + \"(safe-area-inset-top)\"";
  assert.equal(rewrite(rnw, "node_modules/react-native-web/a.js"), "supports('top: constant(safe-area-inset-top)')) return 'constant'; return 'var'; } x = fn + \"(--imitor-safe-area-inset-top)\"");
  assert.match(rewrite("var S = '-apple-system,BlinkMacSystemFont,Roboto'", "node_modules/a.js"), /'var\(--imitor-system-font\),-apple-system,/);
  assert.equal(rewrite("const env = 'env'", "app/a.tsx"), "const env = 'env'");
});

test("resolver: platform files and React Native's platform parts, for the app's own files and only in a frame's bundle", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "imitor-resolve-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const f of ["icon.tsx", "icon.ios.tsx", "map.web.tsx", "map.native.tsx", "plain.tsx", "only.ios.tsx", "both.ios.tsx", "both.ios.js", "both.native.tsx"]) fs.writeFileSync(path.join(root, f), "");
  const resolve = (_context, name, platform) => {
    if (!name.startsWith("./")) return { type: "sourceFile", filePath: `/x/node_modules/${name}/index.js` };
    for (const s of [`.${platform}`, ""]) if (fs.existsSync(path.join(root, `${name}${s}.tsx`))) return { type: "sourceFile", filePath: path.join(root, `${name}${s}.tsx`) };
    throw new Error(`cannot resolve ${name}`);
  };
  const ask = (name, variant, { platform = "web", origin = path.join(root, "app.tsx") } = {}) => resolveForDevice({ originModulePath: origin, customResolverOptions: { imitor: variant } }, name, platform, resolve).filePath;
  const file = (name, variant, opts) => path.basename(ask(name, variant, opts));
  assert.equal(file("./icon", "ios"), "icon.ios.tsx");
  assert.equal(file("./icon", "android"), "icon.tsx");
  assert.equal(file("./icon", undefined), "icon.tsx", "an ordinary web bundle is untouched");
  assert.equal(file("./map", "android"), "map.native.tsx");
  assert.equal(file("./plain", "ios"), "plain.tsx");
  assert.equal(file("./only", "ios"), "only.ios.tsx");
  assert.equal(file("./both", "ios"), "both.ios.tsx");
  assert.throws(() => file("./only", "android"), /cannot resolve/);

  assert.match(ask("react-native", "ios"), /shims[\\/]dev[\\/]react-native\.js$/);
  assert.match(ask("react-native-web/dist/exports/Platform", "ios"), /exports[\\/]Platform\.js$/);
  assert.match(ask("react-native-web/dist/exports/View", "ios"), /node_modules/);
  assert.match(ask("react-native", undefined), /node_modules/);
  const inLibrary = { origin: "/x/node_modules/some-library/index.js" };
  assert.match(ask("react-native", "ios", inLibrary), /node_modules/, "libraries keep the web's Platform");
  assert.match(ask("react-native", "ios", { origin: "/x/node_modules/@react-navigation/elements/lib/Header.js" }), /shims/);
  assert.match(ask("expo-symbols", "ios"), /shims/);
  assert.match(ask("expo-symbols", "android"), /node_modules/);
});

test("startDev: each platform on its own origin, asking Metro for its own bundle; dev.json while it runs", async (t) => {
  const { root, dev, asked } = await fixture(t);
  assert.notEqual(dev.frames.ios, dev.frames.android);
  for (const platform of ["ios", "android"]) {
    const page = await fetch(`${dev.frames[platform]}/deep/link`, { headers: { accept: "text/html" } }).then((r) => r.text());
    assert.ok(page.includes(`resolver.imitor=${platform}`));
    assert.ok(page.includes(`"platform":"${platform}"`));
    assert.ok(page.indexOf("/__imitor_dev/frame.js") < page.indexOf("entry.bundle"));
    assert.match(page, /"state":"signed-in"/, "the config's top-level state");
    await fetch(dev.frames[platform] + ENTRY);
    assert.equal(asked.at(-1).url, `${ENTRY}&resolver.imitor=${platform}`);
  }
  const frame = await fetch(`${dev.frames.ios}/__imitor_dev/frame.js`);
  assert.equal(frame.headers.get("content-type"), "text/javascript");
  const info = await fetch(`${dev.url}/api/dev`).then((r) => r.json());
  assert.deepEqual(info.platforms.map((p) => [p.platform, p.devices[0].name]), [["ios", "iphone-16"], ["android", "pixel-9"]]);
  assert.equal(runningDev(root).url, dev.url);
  await dev.close();
  assert.equal(runningDev(root), null);
});

/** A raw request, for headers fetch would not let through. */
const status = (url, headers) => new Promise((resolve, reject) => http.get(url, { headers }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject));

test("the servers turn away other sites and foreign host names, and Expo sees requests as its own", async (t) => {
  const { dev, asked, metroHost } = await fixture(t);
  const own = new URL(dev.frames.ios).host;
  assert.equal(await status(`${dev.frames.ios}/x.js`, { host: "evil.example" }), 403);
  assert.equal(await status(`${dev.frames.ios}/x.js`, { host: own, origin: "https://evil.example" }), 403);
  assert.equal(await status(`${dev.url}/api/dev`, { host: "evil.example" }), 403);
  assert.equal(asked.length, 0, "none of them reached Metro");
  assert.equal(await status(`${dev.frames.ios}/x.js`, { host: own, origin: dev.frames.ios }), 200);
  assert.deepEqual(asked.at(-1), { url: "/x.js", host: metroHost, origin: `http://${metroHost}` });
});

test("Fast Refresh's WebSocket passes through, and only from the frame's own page", async (t) => {
  const { dev, asked, metroHost } = await fixture(t);
  const { port, host } = new URL(dev.frames.ios);
  const upgrade = (origin) => new Promise((resolve) => {
    let got = "";
    const s = net.connect(Number(port), "127.0.0.1", () => s.write(`GET /hot HTTP/1.1\r\nhost: ${host}\r\norigin: ${origin}\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n`));
    s.on("data", (d) => { got += d; if (got.includes("hello")) s.destroy(); });
    s.on("error", () => {});
    s.on("close", () => resolve(got));
  });
  assert.match(await upgrade(dev.frames.ios), /101 Switching Protocols[\s\S]*hello/);
  assert.deepEqual(asked.at(-1), { url: "/hot", host: metroHost, origin: `http://${metroHost}`, upgrade: true });
  assert.equal(await upgrade("https://evil.example"), "");
  assert.equal(asked.filter((a) => a.upgrade).length, 1);
});

// A page standing in for the app: it says what the frame gives it, and asks for a dialog.
const APP = `
const d = window.__imitorDevice, root = document.getElementById("root");
root.innerHTML = '<p id="info"></p><input placeholder="Name"><button>Ask</button>';
const inset = (s) => getComputedStyle(document.documentElement).getPropertyValue("--imitor-safe-area-inset-" + s).trim();
const dark = matchMedia("(prefers-color-scheme: dark)");
let keyboard = 0, answer = "", loads = (Number(sessionStorage.loads) || 0) + 1; sessionStorage.loads = loads;
const say = () => { document.getElementById("info").textContent = [window.__imitorOS, inset("top"), inset("bottom"), dark.matches ? "dark" : "light", "keyboard " + keyboard, answer, "loads " + loads, window.__imitor.state].join(" | "); };
dark.addEventListener("change", say);
d.onKeyboard("keyboardDidShow", (e) => { keyboard = e.endCoordinates.height; say(); });
d.onKeyboard("keyboardDidHide", () => { keyboard = 0; say(); });
document.querySelector("button").onclick = () => d.dialog({ kind: "alert", title: "Delete?", buttons: [{ text: "Keep", style: "cancel" }, { text: "Delete", onPress: () => { answer = "deleted"; say(); } }] });
say();`;

test("the page: two phones, appearance without a reload, keyboard, alerts, one phone at a time", { skip: !hasPlaywright && "playwright is not installed" }, async (t) => {
  const { dev } = await fixture(t, { bundle: APP });
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(10000);
  await page.goto(dev.url, { waitUntil: "domcontentloaded" });
  const ios = page.frameLocator(".ios iframe"), android = page.frameLocator(".android iframe");
  await ios.getByText("ios | 59px | 34px | light | keyboard 0 |  | loads 1 | signed-in").waitFor();
  await android.getByText("android | 48px | 24px | light").waitFor();
  await page.getByRole("button", { name: "Dark" }).click();
  await ios.getByText("| dark | keyboard 0 |  | loads 1").waitFor();
  await ios.getByPlaceholder("Name").click();
  await ios.getByText("34px | dark | keyboard 336").waitFor();
  await android.getByPlaceholder("Name").click();
  await android.getByText("48px | 0px | dark | keyboard 292").waitFor();
  assert.equal(await page.locator(".android iframe").evaluate((n) => n.clientHeight), 915 - 292, "Android's window shrinks");
  assert.equal(await page.locator(".ios iframe").evaluate((n) => n.clientHeight), 852, "the iPhone's does not");
  await ios.getByRole("button", { name: "Ask" }).click();
  await ios.getByRole("button", { name: "Delete" }).click();
  await ios.getByText("deleted").waitFor();
  await page.locator("#show").getByRole("button", { name: "iOS" }).click();
  assert.equal(await page.locator(".android iframe").getAttribute("src"), "about:blank");
  await ios.getByText("loads 1").waitFor();
});

test("screenshot with dev: the running dev server's platform and the device's safe areas; an error when there is none", { skip: !hasPlaywright && "playwright is not installed" }, async (t) => {
  const { root, dev } = await fixture(t, { bundle: APP });
  const result = await screenshot(root, { dev: true, device: "iphone-se", steps: [{ waitFor: { text: "ios | 20px | 0px | light", exact: false } }] });
  assert.equal(result.failedAt, null, JSON.stringify(result.failedStep));
  assert.equal(result.source, "dev");
  assert.ok(fs.existsSync(path.join(root, result.file)));
  await dev.close();
  await assert.rejects(screenshot(root, { dev: true }), /imitor dev is not running/);
});
