// What the app gets for `import ... from "react-native"` inside a device frame of `imitor dev`: React Native Web, with
// the parts that behave differently per platform (or do nothing on the web) replaced. The page side of the keyboard,
// dialogs, toasts and the status bar is src/dev/frame.js, on globalThis.__imitorDevice.
const React = require("react");
const RNW = require("react-native-web");

const device = globalThis.__imitorDevice || {};
const OS = globalThis.__imitorOS || "web";
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const VERSION = { ios: "26.0", android: 36 }[OS];
const Platform = {
  ...RNW.Platform,
  OS,
  Version: VERSION,
  isPad: false,
  isTV: false,
  isTesting: false,
  constants: OS === "ios" ? { osVersion: VERSION, systemName: "iOS", interfaceIdiom: "phone" } : { Version: VERSION, Release: "16", Brand: "google", Model: "Imitor" },
  select: (choices) => (has(choices, OS) ? choices[OS] : has(choices, "native") ? choices.native : choices.default),
};

const Keyboard = {
  isVisible: () => Boolean(device.keyboard && device.keyboard.height),
  metrics: () => (device.keyboard && device.keyboard.height ? device.keyboardEvent().endCoordinates : undefined),
  dismiss: () => RNW.Keyboard.dismiss(),
  scheduleLayoutAnimation() {},
  addListener(name, listener) {
    // Android has no "will" events.
    const heard = !(OS === "android" && /Will/.test(name)) && device.onKeyboard ? device.onKeyboard(name, listener) : () => {};
    return { remove: heard };
  },
  removeAllListeners() {},
};

/** React Native's own component, which React Native Web leaves out: it makes room for the keyboard. */
function KeyboardAvoidingView({ behavior, enabled = true, keyboardVerticalOffset = 0, contentContainerStyle, style, onLayout, children, ...rest }) {
  const [screenY, setScreenY] = React.useState(null);
  const [frame, setFrame] = React.useState(null);
  const full = React.useRef(null); // the frame without the keyboard, so "height" does not measure its own effect
  React.useEffect(() => {
    const up = (e) => setScreenY(e.endCoordinates.screenY);
    const down = () => setScreenY(null);
    const subs = OS === "ios" ? [Keyboard.addListener("keyboardWillShow", up), Keyboard.addListener("keyboardWillHide", down)] : [Keyboard.addListener("keyboardDidShow", up), Keyboard.addListener("keyboardDidHide", down)];
    return () => subs.forEach((s) => s.remove());
  }, []);
  const measured = (e) => {
    const next = e.nativeEvent.layout;
    if (screenY === null || !full.current) full.current = next;
    setFrame(next);
    if (onLayout) onLayout(e);
  };
  const box = behavior === "height" ? full.current : frame;
  const covered = enabled && screenY !== null && box ? Math.max(box.y + box.height - (screenY - keyboardVerticalOffset), 0) : 0;
  const props = { ...rest, onLayout: measured };
  if (behavior === "height") return React.createElement(RNW.View, { ...props, style: [style, covered > 0 && { height: box.height - covered, flex: 0 }] }, children);
  if (behavior === "position") return React.createElement(RNW.View, { ...props, style }, React.createElement(RNW.View, { style: [contentContainerStyle, { bottom: covered }] }, children));
  if (behavior === "padding") return React.createElement(RNW.View, { ...props, style: [style, { paddingBottom: covered }] }, children);
  return React.createElement(RNW.View, { ...props, style }, children);
}

const dialog = (options) => (device.dialog ? device.dialog(options) : undefined);
const Alert = {
  alert(title, message, buttons, options = {}) {
    const list = buttons && buttons.length ? buttons : [{ text: "OK" }];
    dialog({ kind: "alert", title, message, buttons: OS === "android" ? list.slice(0, 3) : list, cancelable: OS === "android" && options.cancelable !== false, onDismiss: options.onDismiss });
  },
  prompt(title, message, callbackOrButtons, type = "plain-text", defaultValue = "") {
    if (OS !== "ios") return; // iOS only, as in React Native
    const buttons = Array.isArray(callbackOrButtons) ? callbackOrButtons : [{ text: "Cancel", style: "cancel" }, { text: "OK", onPress: callbackOrButtons }];
    dialog({ kind: "alert", title, message, buttons, input: { secure: type === "secure-text", value: defaultValue } });
  },
};
const ActionSheetIOS = {
  showActionSheetWithOptions({ options, title, message, cancelButtonIndex, destructiveButtonIndex }, callback) {
    const destructive = [].concat(destructiveButtonIndex ?? []);
    dialog({ kind: "sheet", title, message, buttons: options.map((text, i) => ({ text, style: i === cancelButtonIndex ? "cancel" : destructive.includes(i) ? "destructive" : "default", onPress: () => callback(i) })) });
  },
  dismissActionSheet: () => device.dismissDialog && device.dismissDialog(),
};
const ToastAndroid = {
  SHORT: 0, LONG: 1, TOP: 48, BOTTOM: 80, CENTER: 17,
  show: (message, duration) => device.toast && device.toast(String(message), duration === 1 ? 3500 : 2000),
  showWithGravity: (message, duration) => ToastAndroid.show(message, duration),
  showWithGravityAndOffset: (message, duration) => ToastAndroid.show(message, duration),
};

let statusBar = { barStyle: "default", hidden: false };
const setStatusBar = (next) => {
  statusBar = { ...statusBar, ...next };
  if (device.statusBar) device.statusBar(statusBar);
};
function StatusBar({ barStyle, hidden }) {
  React.useEffect(() => {
    setStatusBar({ ...(barStyle ? { barStyle } : {}), ...(hidden === undefined ? {} : { hidden }) });
  }, [barStyle, hidden]);
  return null;
}
Object.assign(StatusBar, {
  currentHeight: OS === "android" ? (device.insets ? device.insets.top : 24) : undefined,
  setBarStyle: (barStyle) => setStatusBar({ barStyle }),
  setHidden: (hidden) => setStatusBar({ hidden }),
  setBackgroundColor() {},
  setTranslucent() {},
  setNetworkActivityIndicatorVisible() {},
  pushStackEntry: (props) => (setStatusBar(props), props),
  popStackEntry() {},
  replaceStackEntry: (_old, props) => (setStatusBar(props), props),
});

// Android's back button (the Back control under the frame) goes through these, newest first.
const BackHandler = {
  exitApp() {},
  addEventListener(name, handler) {
    const remove = name === "hardwareBackPress" && device.onBack ? device.onBack(handler) : () => {};
    return { remove };
  },
};

// Semantic colours are custom properties that frame.js defines for both appearances.
const PlatformColor = (...names) => names.reduceRight((fallback, name) => `var(--imitor-color-${String(name).replace(/[^a-zA-Z0-9]+/g, "-")}, ${fallback})`, "currentcolor");
const DynamicColorIOS = ({ light, dark }) => (device.scheme && device.scheme() === "dark" ? dark : light);
const PermissionsAndroid = {
  PERMISSIONS: new Proxy({}, { get: (_t, k) => (typeof k === "string" ? `android.permission.${k}` : undefined) }),
  RESULTS: { GRANTED: "granted", DENIED: "denied", NEVER_ASK_AGAIN: "never_ask_again" },
  check: async () => true,
  request: async () => "granted",
  requestMultiple: async (list) => Object.fromEntries(list.map((p) => [p, "granted"])),
};

const replaced = { Platform, Keyboard, KeyboardAvoidingView, Alert, ActionSheetIOS, ToastAndroid, StatusBar, BackHandler, PlatformColor, DynamicColorIOS, PermissionsAndroid };
const exported = Object.getOwnPropertyDescriptors(RNW);
for (const [name, value] of Object.entries(replaced)) exported[name] = { enumerable: true, value };
exported.__esModule = { value: true };
Object.defineProperties(module.exports, exported);
