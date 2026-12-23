import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
  const label = 'const label = "process.env.EXPO_OS";';
  assert.equal(rewrite(label, "app/a.tsx"), label);
  assert.match(rewrite("<Text>Don't {process.env.EXPO_OS === 'ios'}</Text>", "app/a.tsx"), /globalThis\.__imitorOS/);
  assert.match(rewrite(src, "/x/node_modules/expo-router/build/SafeAreaProvider.js"), /__imitorOS/);
  assert.equal(rewrite(src, "node_modules/expo-router/a.js"), src);
  assert.equal(rewrite(src, "/x/node_modules/expo-router/a.js"), src);
  assert.equal(rewrite("'env(safe-area-inset-top, 4px)'", "app/a.tsx"), "'var(--imitor-safe-area-inset-top, 4px)'");
  const rnw = "supports('top: constant(safe-area-inset-top)')) return 'constant'; return 'env'; } x = fn + \"(safe-area-inset-top)\"";
  assert.equal(rewrite(rnw, "node_modules/react-native-web/a.js"), "supports('top: constant(safe-area-inset-top)')) return 'constant'; return 'var'; } x = fn + \"(--imitor-safe-area-inset-top)\"");
  assert.match(rewrite("var S = '-apple-system,BlinkMacSystemFont,Roboto'", "node_modules/a.js"), /'var\(--imitor-system-font\),-apple-system,/);
  assert.equal(rewrite("const env = 'env'", "app/a.tsx"), "const env = 'env'");
});

test("rewrite: Unistyles gets the frame's insets, and hears when they change", () => {
  const dir = "/x/node_modules/react-native-unistyles/lib/module/web";
  const runtime = new Function("globalThis", `return ({ ${rewrite("get insets() {\n return {\n top: 0,\n ime: 0\n };\n }", `${dir}/runtime.js`)} }).insets`);
  assert.deepEqual(runtime({ __imitorDevice: { unistylesInsets: () => ({ top: 59 }) } }), { top: 59 });
  assert.deepEqual(runtime({}), { top: 0, ime: 0 });
  const heard = [];
  let resized;
  const listener = rewrite("window.addEventListener('resize', () => this.emitChange(N.Dep.Dimensions));", `${dir}/listener.js`);
  new Function("window", "N", listener).call({ emitChange: (d) => heard.push(d) }, { addEventListener: (_name, fn) => { resized = fn; } }, { Dep: { Dimensions: 6, Insets: 9, Ime: 14 } });
  resized();
  assert.deepEqual(heard, [6, 9, 14]);
});

test("resolver: platform files and React Native's platform parts, for the app's own files and only in a frame's bundle", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "imitor-resolve-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const f of ["icon.tsx", "icon.ios.tsx", "map.web.tsx", "map.native.tsx", "plain.tsx", "only.ios.tsx", "both.ios.tsx", "both.ios.js", "both.native.tsx", "menu.tsx", "menu.web.tsx", "order.ts", "order.ios.js", "order.web.tsx", "photo.web.tsx", "stats.web.tsx", "module.web.tsx", "deep.web.tsx", "loop.web.tsx"]) fs.writeFileSync(path.join(root, f), "");
  fs.mkdirSync(path.join(root, "node_modules/leaf-map/ios"), { recursive: true });
  fs.writeFileSync(path.join(root, "photo.tsx"), 'import Map from "leaf-map";');
  fs.writeFileSync(path.join(root, "stats.tsx"), 'import type { Region } from "leaf-map"; type Area = import("leaf-map").Area;');
  fs.writeFileSync(path.join(root, "deep.tsx"), 'import Screen from "./screen";');
  fs.writeFileSync(path.join(root, "screen.tsx"), 'const Map = () => import("leaf-map").then((m) => m.default);');
  fs.writeFileSync(path.join(root, "loop.tsx"), 'import "./loop-b"; import "./photo";');
  fs.writeFileSync(path.join(root, "loop-b.tsx"), 'import "./loop-b"; import "./plain";');
  fs.writeFileSync(path.join(root, "module.tsx"), 'export default requireNativeModule("Leaf");');
  const resolve = (_context, name, platform) => {
    if (name === "leaf-map") return { type: "sourceFile", filePath: path.join(root, "node_modules/leaf-map/index.js") };
    if (!name.startsWith("./")) return { type: "sourceFile", filePath: `/x/node_modules/${name}/index.js` };
    for (const s of [`.${platform}`, ""]) if (fs.existsSync(path.join(root, `${name}${s}.tsx`))) return { type: "sourceFile", filePath: path.join(root, `${name}${s}.tsx`) };
    throw new Error(`cannot resolve ${name}`);
  };
  const ask = (name, variant, { platform = "web", origin = path.join(root, "app.tsx"), hasStandIn } = {}) => resolveForDevice({ originModulePath: origin, customResolverOptions: { imitor: variant }, sourceExts: ["ts", "tsx", "js", "json"] }, name, platform, resolve, hasStandIn).filePath;
  const file = (name, variant, opts) => path.basename(ask(name, variant, opts));
  assert.equal(file("./icon", "ios"), "icon.ios.tsx");
  assert.equal(file("./icon", "android"), "icon.tsx");
  assert.equal(file("./icon", undefined), "icon.tsx", "an ordinary web bundle is untouched");
  assert.equal(file("./map", "android"), "map.native.tsx");
  assert.equal(file("./plain", "ios"), "plain.tsx");
  assert.equal(file("./only", "ios"), "only.ios.tsx");
  assert.equal(file("./both", "ios"), "both.ios.tsx");
  assert.throws(() => file("./only", "android"), /cannot resolve/);
  assert.equal(file("./menu", "ios"), "menu.tsx", "a phone never sees the website's version");
  assert.equal(file("./menu", undefined), "menu.web.tsx");
  assert.equal(file("./menu.web", "ios"), "menu.web.tsx", "asked for by name");
  assert.equal(file("./order", "ios"), "order.ts", "Metro tries every platform for one extension, then the next extension");
  const warned = t.mock.method(console, "warn", () => {});
  assert.equal(file("./photo", "ios"), "photo.web.tsx", "the phone's file needs a native package");
  assert.match(warned.mock.calls[0].arguments[0], /photo\.web\.tsx instead of photo\.tsx, which needs leaf-map/);
  assert.equal(file("./photo", "ios", { hasStandIn: (name) => name === "leaf-map" }), "photo.tsx");
  assert.equal(file("./stats", "ios"), "stats.tsx", "a type is not a need");
  assert.equal(file("./deep", "ios"), "deep.web.tsx", "through another file of the app");
  assert.equal(file("./loop", "ios"), "loop.tsx", "photo has a .web file of its own");
  assert.equal(file("./module", "ios"), "module.web.tsx");

  assert.match(ask("react-native", "ios"), /shims[\\/]dev[\\/]react-native\.js$/);
  assert.match(ask("react-native-web/dist/exports/Platform", "ios"), /exports[\\/]Platform\.js$/);
  assert.match(ask("react-native-web/dist/exports/View", "ios"), /node_modules/);
  assert.match(ask("react-native", undefined), /node_modules/);
  const inLibrary = { origin: "/x/node_modules/some-library/index.js" };
  assert.match(ask("react-native", "ios", inLibrary), /node_modules/, "libraries keep the web's Platform");
  assert.match(ask("react-native", "ios", { origin: "/x/node_modules/@react-navigation/elements/lib/Header.js" }), /shims/);
  const router = "/x/node_modules/expo-router/build";
  assert.match(ask("react-native", "ios", { origin: `${router}/react-navigation/elements/Header/Header.js` }), /shims/);
  assert.match(ask("./NativeTabsView", "ios", { origin: `${router}/native-tabs/NativeBottomTabsNavigator.js` }), /shims[\\/]dev[\\/]native-tabs-view\.js$/);
  assert.match(ask("expo-symbols", "ios"), /shims/);
  assert.match(ask("expo-symbols", "android"), /node_modules/);
  const inShim = { origin: require.resolve("../src/shims/dev/expo-symbols.js") };
  assert.match(ask("expo-symbols", "ios", inShim), /node_modules/, "the stand-in reaches the real package");
});

test("dev-expo.cjs: listens on this computer only, and skips server rendering unless the app has server code", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "imitor-expo-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  write("package.json", "{}");
  write("node_modules/@expo/config/index.js", 'Object.defineProperty(exports, "getConfig", { enumerable: true, get: () => () => ({ exp: { web: { output: process.env.OUTPUT } } }) });');
  write("app/index.tsx", "export default () => null;");
  write("node_modules/expo/bin/cli.js", `
    const net = require("net"), { getConfig } = require("@expo/config");
    const out = { output: getConfig().exp.web.output, hosts: [] };
    const calls = [[0], [0, () => {}], [0, undefined], [0, "::"], [{ port: 0 }], [{ port: 0, host: "0.0.0.0" }], [0, "localhost"]];
    (async () => {
      for (const args of calls) await new Promise((ok) => { const s = net.createServer(); s.once("listening", () => { out.hosts.push(s.address().address); s.close(ok); }); s.listen(...args); });
      console.log(JSON.stringify(out));
    })();`);
  write("node_modules/expo/package.json", JSON.stringify({ name: "expo", exports: { "./bin/cli": "./bin/cli.js" } }));
  const run = (output) => {
    const done = spawnSync(process.execPath, ["--require", require.resolve("../src/dev-expo.cjs"), "node_modules/expo/bin/cli.js"], { cwd: root, encoding: "utf8", env: { ...process.env, OUTPUT: output } });
    assert.equal(done.status, 0, done.stderr);
    return JSON.parse(done.stdout);
  };
  const first = run("static");
  assert.equal(first.output, "single");
  assert.equal(first.hosts.length, 7);
  for (const host of first.hosts) assert.match(host, /^(127\.0\.0\.1|::1)$/);
  assert.equal(run("server").output, "single");
  write("app/plants/[id].tsx", "export async function loader() {}");
  assert.equal(run("server").output, "server", "a data loader");
  write("app/plants/[id].tsx", 'export { default, loader } from "../../screens/plant";');
  assert.equal(run("server").output, "server", "a loader from another file");
  write("app/plants/[id].tsx", "export default () => null;");
  write("app/api/water+api.ts", "export function GET() {}");
  assert.equal(run("server").output, "server", "an API route");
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

// A page that moves through its history as a router does, and shows a modal as React Native Web does.
const ROUTER = `
const root = document.getElementById("root"), where = document.createElement("p");
const say = () => { where.textContent = "at " + location.pathname + " state " + (history.state && history.state.id) + " of " + history.length; };
root.append(where);
for (const [name, act] of [["Push", () => { history.pushState({ id: history.length }, "", "/plant-" + history.length); say(); history.state.id = "changed"; }], ["Modal", () => {
  const modal = document.createElement("div"); modal.setAttribute("aria-modal", "true"); modal.textContent = "modal open"; document.body.append(modal);
  const close = (e) => { if (e.key === "Escape") { modal.remove(); document.removeEventListener("keyup", close); } }; document.addEventListener("keyup", close);
}]]) { const b = document.createElement("button"); b.textContent = name; b.onclick = act; root.append(b); }
addEventListener("popstate", say);
say();`;

test("Back: each phone has its own history, which a reload keeps, and an open modal closes first", { skip: !hasPlaywright && "playwright is not installed" }, async (t) => {
  const { dev } = await fixture(t, { bundle: ROUTER });
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(10000);
  await page.goto(dev.url, { waitUntil: "domcontentloaded" });
  const ios = page.frameLocator(".ios iframe"), android = page.frameLocator(".android iframe");
  const back = () => page.getByRole("button", { name: "Back" }).click();
  await android.getByRole("button", { name: "Push" }).click();
  await android.getByRole("button", { name: "Push" }).click();
  await ios.getByRole("button", { name: "Push" }).click();
  await android.getByText("at /plant-2 state 2 of 3").waitFor();
  await android.getByRole("button", { name: "Modal" }).click();
  await android.getByText("modal open").waitFor();
  await back();
  await android.getByText("modal open").waitFor({ state: "detached" });
  await android.getByText("at /plant-2 state 2").waitFor();
  await back();
  await android.getByText("at /plant-1 state 1").waitFor();
  await page.locator(".android").getByRole("button", { name: "Reload" }).click();
  await android.getByText("at /plant-1 state 1 of 3").waitFor();
  await back();
  await android.getByText("at / state null").waitFor();
  await back();
  await ios.getByText("at /plant-1 state 1 of 2").waitFor();
  assert.equal(page.url(), `${dev.url}/`, "Back on the first screen stays here");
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
