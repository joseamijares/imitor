// The `imitor dev` page: an iPhone and an Android phone showing the app Metro is bundling. Each app runs in an <iframe>
// on its own origin; src/dev/frame.js inside it takes this page's settings and reports what needs drawing around it.
const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text != null) n.textContent = text; return n; };
const NAMES = { "iphone-16": "iPhone 16", "iphone-se": "iPhone SE", "pixel-9": "Pixel 9", "small-android": "Small Android" };
const BEZEL = 10;
const ICONS = '<svg width="58" height="13" viewBox="0 0 58 13" fill="currentColor" aria-hidden="true"><path d="M0 8h3v4H0zM5 6h3v6H5zM10 3h3v9h-3zM15 0h3v12h-3z"/><rect x="26" y=".5" width="27" height="12" rx="3.5" fill="none" stroke="currentColor" opacity=".4"/><rect x="28" y="2.5" width="23" height="8" rx="2"/><rect x="54.5" y="4.5" width="2" height="4" rx="1" opacity=".4"/></svg>';
const LETTERS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const DIGITS = ["123", "456", "789", " 0⌫"];

const saved = (() => { try { return JSON.parse(localStorage.getItem("imitor.dev") || "{}"); } catch { return {}; } })();
const save = () => { try { localStorage.setItem("imitor.dev", JSON.stringify(saved)); } catch { /* storage blocked */ } };

let info;
// A tab left open from an earlier run can load before Metro is up, or while the server restarts.
while (!(info = await fetch("/api/dev").then((r) => r.json()).catch(() => null))) await new Promise((ok) => setTimeout(ok, 500));
document.title = `${info.name} · Imitor dev`;
$("name").textContent = info.name;
saved.scheme = saved.scheme || info.schemes[0] || "light";
saved.show = saved.show || "both";

const phones = info.platforms.map((p) => createPhone(p));

function createPhone({ platform, url, devices }) {
  const key = `${platform}Device`;
  let device = devices.find((d) => d.name === saved[key]) || devices[0];
  let bar = "default", barHidden = false, keyboard = null, loaded = false, ready = false;
  const origin = new URL(url).origin;

  const box = el("section", `dev-device ${platform}`);
  box.setAttribute("aria-label", platform === "ios" ? "iPhone" : "Android phone");
  const controls = el("div", "dev-controls");
  const select = el("select", "field");
  select.setAttribute("aria-label", "Device");
  for (const d of devices) { const o = el("option", "", NAMES[d.name] || d.name); o.value = d.name; o.selected = d === device; select.append(o); }
  const button = (text, title, act) => { const b = el("button", "btn btn-secondary", text); b.type = "button"; b.title = title; b.addEventListener("click", act); return b; };
  controls.append(select);
  if (platform === "android") controls.append(button("Back", "Android's back button", () => send({ imitor: "back" })));
  controls.append(button("Reload", "Start the app again, keeping what it stored", () => send({ imitor: "reload" })), button("Erase", "Clear everything the app stored and start again", () => send({ imitor: "reset" })));
  const frame = el("div", "dev-frame"), scaled = el("div", "dev-scaled");
  const iframe = el("iframe");
  iframe.title = `${info.name} on ${platform === "ios" ? "iOS" : "Android"}`;
  const status = el("div", "dev-over dev-status"), home = el("div", "dev-over dev-home"), keys = el("div", "dev-keyboard"), cutout = el("div");
  status.setAttribute("aria-hidden", "true");
  keys.setAttribute("aria-hidden", "true");
  status.append(el("span", "", platform === "ios" ? "9:41" : "9:30"));
  const icons = el("span", "icons"); icons.innerHTML = ICONS; status.append(icons);
  home.append(el("span"));
  scaled.append(iframe, status, cutout, keys, home);
  frame.append(scaled);
  const caption = el("div", "dev-caption mono", "Bundling…");
  box.append(controls, frame, caption);
  $("stage").append(box);

  const send = (m) => ready && iframe.contentWindow.postMessage(m, origin);
  const settings = () => ({ insets: device.insets, scheme: saved.scheme });
  const keyboardHeight = () => Math.round((platform === "ios" ? 302 : 268) + device.insets.bottom);

  function drawKeyboard() {
    keys.hidden = !keyboard;
    if (!keyboard) return;
    const pad = /^(numeric|decimal|tel|number)$/.test(keyboard.mode || "");
    keys.className = `dev-keyboard${saved.scheme === "dark" ? " dark" : ""}${pad ? " pad" : ""}`;
    keys.style.height = `${keyboardHeight() - 8}px`;
    const rows = (pad ? DIGITS : LETTERS).map((r) => { const row = el("div", "keys"); for (const c of r) row.append(el("span", "", c)); return row; });
    if (!pad) {
      rows[2].prepend(el("span", "", "⇧")); rows[2].append(el("span", "", "⌫"));
      const last = el("div", "keys");
      last.append(el("span", "wide", "123"), el("span", "space", platform === "ios" ? "space" : ""), el("span", "wide", keyboard.enter && keyboard.enter !== "enter" ? keyboard.enter : "return"));
      rows.push(last);
    }
    keys.replaceChildren(...rows);
  }
  function layout() {
    const stage = $("stage"), count = saved.show === "both" ? 2 : 1;
    const room = { w: (stage.clientWidth - 48 - (count - 1) * 56) / count - 2 * BEZEL, h: stage.clientHeight - 32 - 32 - 26 - 10 - 2 * BEZEL };
    const k = Math.max(0.25, Math.min(1, room.h / device.height, room.w / device.width));
    const radius = platform === "ios" ? (device.insets.bottom ? 55 : 0) : 36;
    frame.style.width = `${device.width * k}px`; frame.style.height = `${device.height * k}px`;
    frame.style.borderRadius = `${radius * k + BEZEL}px`;
    scaled.style.width = `${device.width}px`; scaled.style.height = `${device.height}px`; scaled.style.transform = `scale(${k})`;
    scaled.style.borderRadius = `${radius}px`;
    scaled.classList.toggle("dark", saved.scheme === "dark");
    // Android's keyboard shrinks the app's window; the iPhone's covers part of it.
    iframe.style.height = `${device.height - (keyboard && platform === "android" ? keyboardHeight() : 0)}px`;
    iframe.style.colorScheme = saved.scheme;
    status.style.height = `${device.cutout === "island" ? 62 : device.insets.top}px`;
    status.classList.toggle("flat", platform === "ios" && !device.cutout);
    cutout.className = device.cutout === "island" ? "dev-island" : device.cutout === "camera" ? "dev-camera" : "";
    const light = bar === "light-content" || (bar === "default" && saved.scheme === "dark");
    status.classList.toggle("light", light); status.hidden = barHidden; status.style.display = barHidden ? "none" : "";
    home.classList.toggle("light", saved.scheme === "dark"); home.style.display = device.insets.bottom ? "" : "none";
    drawKeyboard();
  }
  select.addEventListener("change", () => { device = devices.find((d) => d.name === select.value); saved[key] = device.name; save(); layout(); if (ready) send({ imitor: "device", settings: settings() }); });

  addEventListener("message", (e) => {
    if (e.source !== iframe.contentWindow || e.origin !== origin) return;
    const m = e.data || {};
    if (m.imitor === "ready") { ready = true; bar = "default"; barHidden = false; keyboard = null; layout(); send({ imitor: "device", settings: settings() }); }
    else if (m.imitor === "status-bar") { bar = m.style || "default"; barHidden = Boolean(m.hidden); layout(); }
    else if (m.imitor === "keyboard") {
      keyboard = m.open ? { mode: m.mode, enter: m.enter } : null;
      layout();
      // After the iframe has its new size, so the app measures the window as it is with the keyboard up.
      requestAnimationFrame(() => requestAnimationFrame(() => send({ imitor: "keyboard-height", height: keyboard ? keyboardHeight() : 0 })));
    } else if (m.imitor === "page") {
      caption.replaceChildren(m.route, ...(m.standIns.length ? [" · ", el("span", "warn", `stand-in: ${m.standIns.join(", ")}`)] : []));
    }
  });

  return {
    layout,
    settingsChanged() { layout(); if (ready) send({ imitor: "device", settings: settings() }); },
    /** A hidden phone is unloaded: it then costs no memory and Metro builds nothing for it. */
    show(on) {
      box.hidden = !on; box.style.display = on ? "" : "none";
      if (on && !loaded) { caption.textContent = "Bundling…"; iframe.src = `${url}/?imitor-device=${encodeURIComponent(JSON.stringify(settings()))}`; }
      if (!on && loaded) { ready = false; iframe.src = "about:blank"; }
      loaded = on;
    },
    platform,
  };
}

function render() {
  for (const [id, value] of [["show", saved.show], ["scheme", saved.scheme]]) for (const b of $(id).children) b.setAttribute("aria-pressed", String(b.dataset.value === value));
  for (const p of phones) { p.show(saved.show === "both" || saved.show === p.platform); p.settingsChanged(); }
}
for (const id of ["show", "scheme"]) $(id).addEventListener("click", (e) => { const v = e.target.dataset.value; if (v) { saved[id] = v; save(); render(); } });
new ResizeObserver(() => phones.forEach((p) => p.layout())).observe($("stage"));

const panel = $("limits-panel");
const list = (items) => { const ul = el("ul"); for (const i of items) ul.append(el("li", "", i)); return ul; };
panel.append(el("h2", "", "Not like the phone"), list(info.notCovered));
if (info.standIns.length) panel.append(el("h2", "", "Replaced by stand-ins"), list(info.standIns.map((s) => `${s.module} (${s.kind})`)));
panel.append(el("p", "", "This is the web build of the app, made to answer like each platform. Check on a real phone before you ship."));
$("limits").addEventListener("click", () => { panel.hidden = !panel.hidden; $("limits").setAttribute("aria-expanded", String(!panel.hidden)); });
addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) $("limits").click(); });

async function memory() {
  if (document.hidden) return;
  const { metro } = await fetch("/api/memory").then((r) => r.json()).catch(() => ({ metro: null }));
  $("memory").textContent = metro ? `Bundler ${Math.round(metro / 1024 / 1024)} MB` : "";
}
render();
memory();
setInterval(memory, 5000);
