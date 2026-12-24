// First script of every page `imitor dev` shows in a device frame, before any of the app's. It makes the page answer
// like the phone the frame stands for: platform name, safe areas, system font, appearance, keyboard, dialogs. The window
// around it (src/dev/dev.js, another origin) sends the settings and draws the status bar and the keyboard. It only obeys
// the origins in window.__imitorDev.parents. Plain browser script, no modules.
(function () {
  "use strict";
  var D = window.__imitorDev || {}, os = D.platform || "ios", root = document.documentElement;
  var framed = window.parent !== window;
  var embedder = location.ancestorOrigins && location.ancestorOrigins[0]; // not in Firefox: every allowed origin is tried
  var parents = (D.parents || []).filter(function (o) { return !embedder || o === embedder; });
  window.__imitorOS = os;

  function get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }
  function post(m) {
    if (framed) parents.forEach(function (o) { try { window.parent.postMessage(m, o); } catch (e) { /* wrong origin: dropped */ } });
  }

  // Settings in force: from the address on the first load, then kept for the tab's session so reloads keep them.
  var saved = {};
  try { saved = JSON.parse(get("imitor-device") || "{}"); } catch (e) { /* start from the defaults */ }
  var S = { insets: D.insets || { top: 0, bottom: 0 }, scheme: null, motion: null };
  for (var k in saved) S[k] = saved[k];
  var url = new URL(location.href), given = url.searchParams.get("imitor-device");
  if (given !== null) {
    try { var g = JSON.parse(given); for (k in g) S[k] = g[k]; } catch (e) { /* not ours */ }
    url.searchParams.delete("imitor-device");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }

  /* ---------- Safe areas, font, colours ---------- */
  var COLORS = {
    label: ["#000000", "#FFFFFF"], secondaryLabel: ["rgba(60,60,67,0.6)", "rgba(235,235,245,0.6)"], tertiaryLabel: ["rgba(60,60,67,0.3)", "rgba(235,235,245,0.3)"],
    quaternaryLabel: ["rgba(60,60,67,0.18)", "rgba(235,235,245,0.16)"], placeholderText: ["rgba(60,60,67,0.3)", "rgba(235,235,245,0.3)"], link: ["#007AFF", "#0984FF"],
    separator: ["rgba(60,60,67,0.29)", "rgba(84,84,88,0.6)"], opaqueSeparator: ["#C6C6C8", "#38383A"], systemBackground: ["#FFFFFF", "#000000"],
    secondarySystemBackground: ["#F2F2F7", "#1C1C1E"], tertiarySystemBackground: ["#FFFFFF", "#2C2C2E"], systemGroupedBackground: ["#F2F2F7", "#000000"],
    secondarySystemGroupedBackground: ["#FFFFFF", "#1C1C1E"], tertiarySystemGroupedBackground: ["#F2F2F7", "#2C2C2E"], systemFill: ["rgba(120,120,128,0.2)", "rgba(120,120,128,0.36)"],
    systemBlue: ["#007AFF", "#0A84FF"], systemGreen: ["#34C759", "#30D158"], systemRed: ["#FF3B30", "#FF453A"], systemOrange: ["#FF9500", "#FF9F0A"], systemYellow: ["#FFCC00", "#FFD60A"],
    systemPink: ["#FF2D55", "#FF375F"], systemPurple: ["#AF52DE", "#BF5AF2"], systemTeal: ["#30B0C7", "#40C8E0"], systemIndigo: ["#5856D6", "#5E5CE6"], systemGray: ["#8E8E93", "#8E8E93"],
    systemGray2: ["#AEAEB2", "#636366"], systemGray3: ["#C7C7CC", "#48484A"], systemGray4: ["#D1D1D6", "#3A3A3C"], systemGray5: ["#E5E5EA", "#2C2C2E"], systemGray6: ["#F2F2F7", "#1C1C1E"]
  };
  var systemDark = window.matchMedia ? window.matchMedia.call(window, "(prefers-color-scheme: dark)") : { matches: false };
  var scheme = function () { return S.scheme || (systemDark.matches ? "dark" : "light"); };
  function roboto(name) {
    var face = "@font-face{font-family:'" + name + "';font-weight:100 900;font-display:block;", from = "src:url(/__imitor_dev/fonts/roboto-latin-";
    return face + from + "wght-normal.woff2)}" + face + "font-style:italic;" + from + "wght-italic.woff2)}" +
      face + from + "ext-wght-normal.woff2);unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+1EF2-1EFF,U+20A0-20AB,U+20AD-20C0}";
  }
  var FONTS = os === "android"
    ? roboto("Imitor Roboto") + roboto("Roboto") + roboto("normal") // "normal" is Android's name for the system font
    : "@font-face{font-family:ui-monospace;src:local('SF Mono'),local('SFMono-Regular'),local('Menlo'),local('Menlo-Regular'),local('DejaVu Sans Mono'),local('Liberation Mono')}" +
      "@font-face{font-family:ui-serif;src:local('New York'),local('NewYork-Regular'),local('Times New Roman')}" +
      "@font-face{font-family:ui-rounded;src:local('SF Pro Rounded'),local('SFProRounded-Regular'),local('Helvetica Neue'),local('Arial'),local('Liberation Sans')}"; // Chrome knows none of Apple's names
  var sheet = document.createElement("style");
  sheet.textContent = FONTS + "*{scrollbar-width:none}*::-webkit-scrollbar{display:none}html,body{overscroll-behavior:none}";
  root.appendChild(sheet);
  root.style.setProperty("--imitor-system-font", os === "android" ? "'Imitor Roboto'" : "-apple-system");
  var insetsWere = null;
  function bottomInset() { return os === "android" && keyboard.height ? 0 : S.insets.bottom; }
  function applyInsets() {
    root.style.setProperty("--imitor-safe-area-inset-top", S.insets.top + "px");
    root.style.setProperty("--imitor-safe-area-inset-bottom", bottomInset() + "px");
    root.style.setProperty("--imitor-safe-area-inset-left", "0px");
    root.style.setProperty("--imitor-safe-area-inset-right", "0px");
    var now = S.insets.top + "," + bottomInset() + "," + keyboard.height;
    if (now === insetsWere) return;
    insetsWere = now;
    window.dispatchEvent(new Event("resize")); // libraries that read the insets in JavaScript read them again
  }
  function applyScheme() {
    var i = scheme() === "dark" ? 1 : 0;
    root.style.colorScheme = scheme();
    if (os === "ios") for (var c in COLORS) root.style.setProperty("--imitor-color-" + c, COLORS[c][i]);
  }

  /* ---------- Appearance and motion: matchMedia answers with the frame's settings and tells listeners of a change ---------- */
  var queries = [];
  if (window.matchMedia) {
    var real = window.matchMedia.bind(window);
    window.matchMedia = function (query) {
      var q = String(query).toLowerCase().replace(/\s+/g, ""), m, answer;
      if ((m = /^\(prefers-color-scheme:(dark|light)\)$/.exec(q))) answer = function () { return scheme() === m[1]; };
      else if ((m = /^\(prefers-reduced-motion(?::(reduce|no-preference))?\)$/.exec(q)) && S.motion) answer = function () { return (m[1] || "reduce") === S.motion; };
      else return real(query);
      var list = new EventTarget(), was = answer();
      var api = {
        media: String(query), onchange: null, get matches() { return answer(); },
        addEventListener: list.addEventListener.bind(list), removeEventListener: list.removeEventListener.bind(list), dispatchEvent: list.dispatchEvent.bind(list),
        addListener: function (f) { list.addEventListener("change", f); }, removeListener: function (f) { list.removeEventListener("change", f); }
      };
      queries.push(function () {
        if (answer() === was) return;
        was = answer();
        var e = new Event("change"); e.matches = was; e.media = api.media;
        list.dispatchEvent(e);
        if (api.onchange) api.onchange(e);
      });
      return api;
    };
  }

  /* ---------- Keyboard ---------- */
  var keyboard = { height: 0, wanted: false }, listeners = [];
  function keyboardEvent() {
    var h = keyboard.height;
    // On Android the window has already shrunk by the keyboard's height; on iOS the keyboard covers it.
    var y = os === "android" ? innerHeight : innerHeight - h;
    return { duration: 250, easing: "keyboard", isEventFromThisApp: true, startCoordinates: { screenX: 0, screenY: innerHeight, width: innerWidth, height: 0 }, endCoordinates: { screenX: 0, screenY: y, width: innerWidth, height: h } };
  }
  function emit(names) { names.forEach(function (n) { listeners.slice().forEach(function (l) { if (l.name === n) l.fn(keyboardEvent()); }); }); }
  function setKeyboard(height) {
    if (height === keyboard.height) return;
    keyboard.height = height;
    applyInsets();
    emit(height ? ["keyboardWillShow", "keyboardWillChangeFrame", "keyboardDidShow", "keyboardDidChangeFrame"] : ["keyboardWillHide", "keyboardWillChangeFrame", "keyboardDidHide", "keyboardDidChangeFrame"]);
  }
  var NOT_TEXT = /^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/;
  var textField = function (el) { return !!el && (el.tagName === "TEXTAREA" || el.isContentEditable || (el.tagName === "INPUT" && !NOT_TEXT.test(el.type))) && !el.readOnly; };
  function focusChanged() {
    setTimeout(function () { // the next field takes the focus after this one lets go
      var el = document.activeElement, wants = document.hasFocus() && textField(el) && el.getAttribute("inputmode") !== "none";
      if (wants === keyboard.wanted) return;
      keyboard.wanted = wants;
      post({ imitor: "keyboard", open: wants, mode: wants ? el.getAttribute("inputmode") || el.type : null, enter: wants ? el.getAttribute("enterkeyhint") : null });
    }, 0);
  }
  document.addEventListener("focusin", focusChanged);
  document.addEventListener("focusout", focusChanged);

  /* ---------- Alerts, action sheets, toasts ---------- */
  var CSS_DIALOG = "*{box-sizing:border-box;margin:0;font-family:" + (os === "android" ? "'Imitor Roboto'" : "-apple-system") + ",system-ui,sans-serif}" +
    ".back{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.32);z-index:2147483000}" +
    ".sheet{align-items:flex-end;padding:0 8px calc(8px + var(--imitor-safe-area-inset-bottom,0px))}button{border:0;background:none;cursor:pointer;color:var(--tint)}" +
    ".ios{--tint:#007AFF;color:#000}.ios .box{width:270px;border-radius:14px;background:#F2F2F2;overflow:hidden;text-align:center}.ios.dark{--tint:#0A84FF;color:#fff}.ios.dark .box{background:#252525}" +
    ".ios.sheet .stack{width:100%;display:grid;gap:8px}.ios.sheet .box{width:100%}.ios .head{padding:19px 16px 20px}.ios h2{font-size:17px;line-height:22px;font-weight:600}.ios p{font-size:13px;line-height:18px;margin-top:2px;white-space:pre-wrap}" +
    ".ios.sheet .head{padding:14px 16px;color:#8E8E93}.ios.sheet h2{font-size:13px;line-height:18px}.ios .row{display:flex;border-top:.5px solid rgba(60,60,67,.29)}.ios.dark .row{border-color:rgba(84,84,88,.65)}.ios .row.col{flex-direction:column}" +
    ".ios button{flex:1;min-height:44px;font-size:17px}.ios .row:not(.col) button+button{border-left:.5px solid rgba(60,60,67,.29)}.ios .row.col button+button{border-top:.5px solid rgba(60,60,67,.29)}.ios.sheet button{min-height:57px;font-size:20px;width:100%}" +
    ".ios .cancel{font-weight:600}.ios .destructive{color:#FF3B30}input{width:100%;margin-top:14px;padding:6px 8px;border-radius:7px;border:.5px solid rgba(60,60,67,.29);background:Canvas;color:CanvasText;font-size:13px}" +
    ".android{--tint:#415F91;color:#191C20}.android .box{width:min(312px,calc(100% - 48px));border-radius:28px;background:#ECEEF7;padding:24px}.android.dark{--tint:#AAC7FF;color:#E2E2E9}.android.dark .box{background:#282A2F}" +
    ".android h2{font-size:24px;line-height:32px;font-weight:400}.android p{font-size:14px;line-height:20px;margin-top:16px;opacity:.8;white-space:pre-wrap}.android .row{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}.android button{height:40px;padding:0 12px;font-size:14px;font-weight:500;border-radius:20px}.android .first{margin-right:auto}" +
    ".toast{position:fixed;left:50%;bottom:calc(64px + var(--imitor-safe-area-inset-bottom,0px));transform:translateX(-50%);max-width:80%;padding:12px 20px;border-radius:24px;background:#2F3036;color:#F0F0F7;font-size:14px;z-index:2147483001}";
  var open = [];
  function layer() {
    var host = document.createElement("div"), shadow = host.attachShadow({ mode: "open" }), style = document.createElement("style");
    style.textContent = CSS_DIALOG;
    shadow.appendChild(style);
    document.body.appendChild(host);
    return { host: host, shadow: shadow };
  }
  function make(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function dialog(o) {
    var l = layer(), sheetKind = o.kind === "sheet", input = null, before = document.activeElement;
    var back = make("div", "back " + os + (sheetKind ? " sheet" : "") + (scheme() === "dark" ? " dark" : ""));
    var box = make("div", "box");
    box.setAttribute("role", "alertdialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", String(o.title || o.message || "Alert"));
    function close() {
      l.host.remove();
      open = open.filter(function (x) { return x !== entry; });
      if (before && before.focus && !textField(before)) before.focus();
    }
    var entry = { close: close, cancel: o.cancelable ? function () { close(); if (o.onDismiss) o.onDismiss(); } : null };
    function button(b, extra) {
      var n = make("button", (b.style || "default") + (extra || ""), b.text || "OK");
      n.type = "button";
      n.addEventListener("click", function () { close(); if (b.onPress) b.onPress(input ? input.value : undefined); });
      return n;
    }
    if (o.title || o.message || o.input) {
      var head = make("div", "head");
      if (o.title) head.appendChild(make("h2", "", o.title));
      if (o.message) head.appendChild(make("p", "", o.message));
      if (o.input) { input = make("input"); input.type = o.input.secure ? "password" : "text"; input.value = o.input.value; head.appendChild(input); }
      box.appendChild(head);
    }
    var buttons = o.buttons, stack = null;
    if (sheetKind) {
      stack = make("div", "stack"); stack.appendChild(box);
      buttons.filter(function (b) { return b.style === "cancel"; }).forEach(function (b) { var c = make("div", "box"); c.appendChild(button(b)); stack.appendChild(c); });
      buttons = buttons.filter(function (b) { return b.style !== "cancel"; });
    } else if (os === "ios" && buttons.length === 2 && buttons[1].style === "cancel") buttons = [buttons[1], buttons[0]]; // iOS puts Cancel first
    var row = make("div", "row" + (os === "ios" && (sheetKind || buttons.length > 2) ? " col" : ""));
    buttons.forEach(function (b, i) { row.appendChild(button(b, os === "android" && buttons.length === 3 && i === 0 ? " first" : "")); });
    box.appendChild(row);
    back.appendChild(stack || box);
    back.addEventListener("click", function (e) { if (e.target === back && entry.cancel) entry.cancel(); });
    l.shadow.appendChild(back);
    open.push(entry);
    (input || row.querySelector("button")).focus();
  }
  function toast(text, ms) { var l = layer(); l.shadow.appendChild(make("div", "toast", text)); setTimeout(function () { l.host.remove(); }, ms); }

  /* ---------- History: a browser tab keeps one for all its frames, so each phone gets its own here ---------- */
  function ownHistory() {
    var replace = history.replaceState.bind(history), kept = null;
    // A copy: the app can change the object that history.state gives it, which must not change the entry.
    function here() { return { state: structuredClone(history.state), url: location.href }; }
    try { kept = JSON.parse(get("imitor-history")); } catch (e) { /* start again */ }
    var H = kept && kept.entries && kept.entries[kept.at] && kept.entries[kept.at].url === location.href ? kept : { at: 0, entries: [here()] };
    function keep() { try { put("imitor-history", JSON.stringify(H)); } catch (e) { /* a state that is not JSON: lost on reload */ } }
    function go(by) {
      by = Number(by) || 0;
      if (!by) return location.reload();
      setTimeout(function () { // as in a browser: the page hears of it later
        var entry = H.entries[H.at + by], from = location.href;
        if (!entry) return;
        H.at += by;
        replace(entry.state, "", entry.url);
        keep();
        window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
        if (from.split("#")[0] === entry.url.split("#")[0] && from !== entry.url) window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: from, newURL: entry.url }));
      }, 0);
    }
    history.replaceState = function (state, title, to) {
      replace(state, title, to);
      H.entries[H.at] = here();
      keep();
    };
    history.pushState = function (state, title, to) {
      replace(state, title, to);
      H.entries = H.entries.slice(0, ++H.at).concat(here());
      keep();
    };
    history.go = go;
    history.back = function () { go(-1); };
    history.forward = function () { go(1); };
    Object.defineProperty(history, "length", { configurable: true, get: function () { return H.entries.length; } });
    keep();
  }
  if (framed) ownHistory();

  /* ---------- Android's back ---------- */
  var backs = [];
  /** An open Modal of React Native Web's, which it mounts outside the app's root and closes on Escape. */
  function openModal() {
    return Array.prototype.some.call(document.querySelectorAll('[aria-modal="true"]'), function (n) { return !n.closest("#root") && n.getClientRects().length > 0; });
  }
  function goBack() {
    var top = open[open.length - 1];
    if (top) { if (top.cancel) top.cancel(); return; }
    if (openModal()) { document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true })); return; }
    for (var i = backs.length - 1; i >= 0; i--) if (backs[i]()) return;
    history.back();
  }

  window.__imitorDevice = {
    platform: os, insets: S.insets, keyboard: keyboard, keyboardEvent: keyboardEvent, scheme: scheme, dialog: dialog, toast: toast,
    dismissDialog: function () { if (open.length) open[open.length - 1].close(); },
    unistylesInsets: function () { return { top: S.insets.top, bottom: bottomInset(), left: 0, right: 0, ime: os === "ios" ? keyboard.height : 0 }; },
    statusBar: function (s) { post({ imitor: "status-bar", style: s.barStyle, hidden: !!s.hidden }); },
    onKeyboard: function (name, fn) { var l = { name: name, fn: fn }; listeners.push(l); return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; },
    onBack: function (fn) { backs.push(fn); return function () { backs = backs.filter(function (x) { return x !== fn; }); }; }
  };

  /** Take new settings while the app runs: nothing reloads, so the app keeps its state. */
  function apply(next) {
    for (var k in next) if (k in S) S[k] = next[k];
    window.__imitorDevice.insets = S.insets;
    put("imitor-device", JSON.stringify(S));
    applyInsets(); applyScheme();
    queries.forEach(function (q) { q(); });
  }
  apply({});

  async function reset() {
    [window.localStorage, window.sessionStorage].forEach(function (s) { try { s.clear(); } catch (e) { /* storage blocked */ } });
    try { (await indexedDB.databases()).forEach(function (d) { indexedDB.deleteDatabase(d.name); }); } catch (e) { /* not supported */ }
    put("imitor-device", JSON.stringify(S));
    location.replace("/");
  }

  window.addEventListener("message", function (e) {
    if (!framed || e.source !== window.parent || parents.indexOf(e.origin) < 0) return;
    var m = e.data || {};
    if (m.imitor === "device") apply(m.settings || {});
    else if (m.imitor === "keyboard-height") setKeyboard(Number(m.height) || 0);
    else if (m.imitor === "blur" && document.activeElement) document.activeElement.blur();
    else if (m.imitor === "back") goBack();
    else if (m.imitor === "reload") location.reload();
    else if (m.imitor === "reset") reset();
  });

  if (!framed) return;
  var last = null;
  function report() {
    var stubs = {};
    document.querySelectorAll("[data-imitor-stub]").forEach(function (n) { if (!n.checkVisibility || n.checkVisibility({ visibilityProperty: true, opacityProperty: true })) stubs[n.getAttribute("data-imitor-stub")] = true; });
    var now = { imitor: "page", route: location.pathname + location.search, standIns: Object.keys(stubs).sort() }, key = JSON.stringify(now);
    if (key !== last) { last = key; post(now); }
  }
  document.addEventListener("DOMContentLoaded", function () { post({ imitor: "ready" }); report(); setInterval(report, 500); });
})();
