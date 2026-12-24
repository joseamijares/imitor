// Expo Router's native tabs inside a device frame. Its web version is a website's menu at the top of the page; this draws
// what the phone's own tab bar looks like: iOS 26's floating bar, or Android's Material 3 navigation bar.
const React = require("react");
const { Image, Pressable, Text, View, useColorScheme } = require("react-native-web");
const { SymbolView } = require("./expo-symbols.js");

// The navigator looks a pressed tab up by route key up to SDK 57 and by name from SDK 58.
const KEY = parseInt(require("expo-router/package.json").version, 10) >= 58 ? "name" : "routeKey";
const h = React.createElement;
const device = globalThis.__imitorDevice || {};
const IOS = globalThis.__imitorOS === "ios";
const FILL = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 };

const COLORS = {
  ios: [
    { bar: "rgba(255,255,255,0.72)", edge: "rgba(0,0,0,0.06)", text: "#000000", selected: "#007AFF", pill: "rgba(120,120,128,0.16)", badge: "#FF3B30", badgeText: "#FFFFFF" },
    { bar: "rgba(36,36,38,0.72)", edge: "rgba(255,255,255,0.12)", text: "#FFFFFF", selected: "#0A84FF", pill: "rgba(120,120,128,0.32)", badge: "#FF453A", badgeText: "#FFFFFF" },
  ],
  android: [
    { bar: "#ECEEF7", text: "#44474E", selected: "#191C20", icon: "#131C2B", pill: "#DAE2F9", badge: "#BA1A1A", badgeText: "#FFFFFF" },
    { bar: "#1D2024", text: "#C4C6D0", selected: "#E2E2E9", icon: "#DAE2F9", pill: "#3E4759", badge: "#FFB4AB", badgeText: "#690005" },
  ],
};

/** The tabs, one shape for every Expo Router version: SDK 54 passes the navigator's state instead. */
function tabsOf({ tabs, builder }) {
  if (tabs) return tabs;
  const { state, descriptors } = builder;
  return state.routes
    .filter(({ key }) => descriptors[key].options.hidden !== true)
    .map(({ key, name }) => ({ routeKey: key, name, options: descriptors[key].options, contentRenderer: () => descriptors[key].render() }));
}
function focusedKey({ tabs, builder, focusedIndex }) {
  return tabs ? tabs[focusedIndex] && tabs[focusedIndex].routeKey : (builder.state.routes[focusedIndex] || builder.state.routes[0]).key;
}
/** A setting for one tab: its own, or the bar's (SDK 54 leaves those on the props, some as { default, selected }). */
function setting(props, options, name, selected) {
  if (options[name] !== undefined) return options[name];
  const value = props[name];
  const states = value && typeof value === "object" && ("default" in value || "selected" in value);
  return states ? value[selected ? "selected" : "default"] : selected ? undefined : value;
}

/** The image of an icon: a source, or the promise of one that Expo Router makes for an icon font. */
function useSource(src) {
  const [made, setMade] = React.useState(null);
  const waits = Boolean(src && typeof src.then === "function");
  React.useEffect(() => {
    if (!waits) return undefined;
    let on = true;
    src.then((image) => on && setMade({ src, image }), () => {});
    return () => { on = false; };
  }, [src, waits]);
  if (!waits) return src;
  return made && made.src === src ? made.image : null;
}
function Icon({ icon, color, tinted }) {
  const size = IOS ? 28 : 24;
  const source = useSource(icon && icon.src);
  if (!icon) return null;
  if (icon.src) {
    const generated = typeof icon.src.then === "function";
    const tint = generated || (icon.renderingMode ? icon.renderingMode === "template" : tinted);
    return h(View, { style: { width: size, height: size } }, source ? h(Image, { source, resizeMode: "contain", style: [{ width: size, height: size }, tint && { tintColor: color }] }) : null);
  }
  // Images in the native project: a page can only name them.
  const name = icon.sf || icon.xcasset || icon.drawable;
  if (icon.sf) return h(SymbolView, { name, size: 24, tintColor: color });
  return h(View, { dataSet: { imitorStub: "native-image" }, accessibilityLabel: `Image ${name}`, style: { width: 22, height: 22, borderWidth: 1, borderStyle: "dashed", borderColor: color, borderRadius: 4 } });
}

function Tab({ props, tab, selected, colors, showLabel, onPress }) {
  const { options, name } = tab;
  const base = setting(props, options, "labelStyle", false);
  const label = { ...base, ...(selected ? options.selectedLabelStyle || (options.labelStyle ? null : setting(props, {}, "labelStyle", true)) : null) };
  const own = selected ? options.selectedLabelStyle || setting(props, {}, "labelStyle", true) : base;
  const color = (own && own.color) || (selected && props.tintColor) || colors[selected ? "selected" : "text"];
  const iconColor = setting(props, options, "iconColor", false);
  const selectedIconColor = options.selectedIconColor || setting(props, {}, "iconColor", true) || props.tintColor;
  const drawn = (selected ? selectedIconColor || colors.icon || colors.selected : iconColor) || colors.text;
  const title = options.title === undefined ? name : options.title;
  const badge = options.badgeValue;
  const indicator = options.disableIndicator || props.disableIndicator ? "transparent" : setting(props, options, "indicatorColor", false) || colors.pill;
  const icon = h(View, null,
    h(Icon, { icon: (selected && options.selectedIcon) || options.icon || (IOS && options.role === "search" ? { sf: "magnifyingglass" } : null), color: drawn, tinted: !IOS || Boolean(iconColor || selectedIconColor) }),
    badge ? h(View, { style: { position: "absolute", top: -4, left: IOS ? 18 : 14, minWidth: badge.trim() ? 16 : 8, height: badge.trim() ? 16 : 8, paddingHorizontal: badge.trim() ? 4 : 0, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: (selected && options.selectedBadgeBackgroundColor) || setting(props, options, "badgeBackgroundColor", false) || colors.badge } },
      badge.trim() ? h(Text, { style: { fontSize: 11, lineHeight: 16, color: setting(props, options, "badgeTextColor", false) || colors.badgeText } }, badge) : null) : null);
  const text = title && showLabel ? h(Text, { numberOfLines: 1, style: [IOS ? { fontSize: 10, lineHeight: 12, fontWeight: "600", marginTop: 1 } : { fontSize: 12, lineHeight: 16, fontWeight: selected ? "700" : "500", marginTop: 4 }, label, { color }] }, title) : null;
  return h(Pressable, {
    role: "tab", "aria-selected": selected, disabled: options.disabled, onPress, testID: options.tabBarItemTestID,
    accessibilityLabel: options.tabBarItemAccessibilityLabel || title || options.hiddenTitle || name,
    style: [{ alignItems: "center", justifyContent: "center" }, IOS ? { flex: 1, maxWidth: 94, minWidth: 54, height: 54, borderRadius: 27, backgroundColor: selected ? colors.pill : "transparent" } : { flex: 1, height: 80 }],
  }, IOS ? icon : h(View, { style: { width: 64, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: selected ? indicator : "transparent" } }, icon), text);
}

/** On Android the keyboard covers the tab bar, and the frame's window ends where the keyboard starts. */
function useKeyboard() {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (IOS || !device.onKeyboard) return undefined;
    const off = [device.onKeyboard("keyboardDidShow", () => setOpen(true)), device.onKeyboard("keyboardDidHide", () => setOpen(false))];
    return () => off.forEach((remove) => remove());
  }, []);
  return open;
}

exports.__esModule = true;
exports.NativeTabsView = function NativeTabsView(props) {
  const colors = COLORS[IOS ? "ios" : "android"][useColorScheme() === "dark" ? 1 : 0];
  const covered = useKeyboard();
  const tabs = tabsOf(props);
  const current = focusedKey(props);
  const focused = tabs.find((t) => t.routeKey === current) || tabs[0];
  if (!focused) return null;
  const select = (tab) => () => {
    if (props.builder) {
      if (tab !== focused) props.builder.navigation.dispatch({ type: "JUMP_TO", target: props.builder.state.key, payload: { name: tab.name } });
    } else if ("provenance" in props) props.onTabChange({ selectedKey: tab[KEY], provenance: props.provenance, isNativeAction: true });
    else props.onTabChange(tab.routeKey);
  };
  const mode = focused.options.labelVisibilityMode || props.labelVisibilityMode || "auto";
  const labelled = (tab) => IOS || mode === "labeled" || (mode !== "unlabeled" && (tab === focused || (mode === "auto" && tabs.length <= 3)));
  const button = (tab, shown = tab) => h(Tab, { key: tab.routeKey, props, tab: shown, selected: tab === focused, colors, showLabel: labelled(tab), onPress: select(tab) });

  // Hidden tabs keep their layout, as on a phone: an animation that ends in one still measures the right place.
  const hidden = { visibility: "hidden", opacity: 0, zIndex: -1, pointerEvents: "none" };
  const screens = h(View, { key: "screens", style: { flex: 1, zIndex: 0 } }, tabs.map((tab) =>
    h(View, { key: tab.routeKey, role: "tabpanel", style: [FILL, tab.options.contentStyle, tab !== focused && hidden] }, tab.contentRenderer())));
  if (props.hidden || covered) return h(View, { style: { flex: 1 } }, screens);

  if (IOS) {
    // iOS 26 gives a search tab a bubble of its own at the end.
    const search = tabs.filter((t) => t.options.role === "search");
    const glass = { flexDirection: "row", padding: 4, height: 62, borderRadius: 31, backgroundColor: colors.bar, borderWidth: 0.5, borderColor: colors.edge, backdropFilter: "blur(20px) saturate(1.8)", boxShadow: "0 8px 32px rgba(0,0,0,0.12)" };
    const inset = device.insets ? device.insets.bottom : 34;
    return h(View, { style: { flex: 1 } }, screens,
      h(View, { key: "bar", role: "tablist", pointerEvents: "box-none", style: { position: "absolute", left: 21, right: 21, bottom: inset ? 21 : 8, flexDirection: "row", justifyContent: "center", gap: 8 } },
        h(View, { style: [glass, { flexGrow: 1, flexShrink: 1, maxWidth: (tabs.length - search.length) * 94 + 9 }] }, tabs.filter((t) => !search.includes(t)).map((tab) => button(tab))),
        search.map((tab) => h(View, { key: tab.routeKey, style: [glass, { width: 62 }] }, button(tab, { ...tab, options: { ...tab.options, title: "", hiddenTitle: tab.options.title || "Search" } })))));
  }
  return h(View, { style: { flex: 1 } }, screens,
    h(View, { key: "bar", role: "tablist", style: { flexDirection: "row", paddingBottom: "var(--imitor-safe-area-inset-bottom)", backgroundColor: setting(props, focused.options, "backgroundColor", false) || colors.bar } }, tabs.map((tab) => button(tab))));
};
