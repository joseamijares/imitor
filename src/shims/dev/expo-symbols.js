// SF Symbols are Apple's and only drawn on Apple devices. In the iOS frame a common symbol is drawn with the closest
// Ionicons glyph (when the app has @expo/vector-icons), another with the Material Symbol the app names for Android or the
// web, and any other as an outlined box with the symbol's name as its label. All are marked as a stand-in.
const React = require("react");
const { StyleSheet, View } = require("react-native-web");
const vector = require("@expo/vector-icons/Ionicons");
const symbols = require("expo-symbols");
const Ionicons = vector && (vector.default || vector);

const GLYPHS = {
  house: "home-outline", "house.fill": "home", "paperplane.fill": "paper-plane", paperplane: "paper-plane-outline",
  "chevron.right": "chevron-forward", "chevron.left": "chevron-back", "chevron.up": "chevron-up", "chevron.down": "chevron-down",
  "chevron.left.forwardslash.chevron.right": "code-slash", magnifyingglass: "search", gear: "settings-outline", gearshape: "settings-outline",
  "gearshape.fill": "settings", person: "person-outline", "person.fill": "person", "person.2": "people-outline", "person.2.fill": "people",
  "person.crop.circle": "person-circle-outline", "person.crop.circle.fill": "person-circle", heart: "heart-outline", "heart.fill": "heart",
  star: "star-outline", "star.fill": "star", bell: "notifications-outline", "bell.fill": "notifications", plus: "add", minus: "remove",
  "plus.circle": "add-circle-outline", "plus.circle.fill": "add-circle", xmark: "close", "xmark.circle": "close-circle-outline",
  "xmark.circle.fill": "close-circle", checkmark: "checkmark", "checkmark.circle": "checkmark-circle-outline", "checkmark.circle.fill": "checkmark-circle",
  trash: "trash-outline", "trash.fill": "trash", pencil: "pencil", "square.and.pencil": "create-outline", "square.and.arrow.up": "share-outline",
  calendar: "calendar-outline", clock: "time-outline", "clock.fill": "time", camera: "camera-outline", "camera.fill": "camera", photo: "image-outline",
  "photo.fill": "image", envelope: "mail-outline", "envelope.fill": "mail", phone: "call-outline", "phone.fill": "call", map: "map-outline", "map.fill": "map",
  mappin: "location-outline", "location.fill": "navigate", cart: "cart-outline", "cart.fill": "cart", creditcard: "card-outline", "creditcard.fill": "card",
  lock: "lock-closed-outline", "lock.fill": "lock-closed", eye: "eye-outline", "eye.slash": "eye-off-outline", ellipsis: "ellipsis-horizontal",
  "ellipsis.circle": "ellipsis-horizontal-circle-outline", "info.circle": "information-circle-outline", "questionmark.circle": "help-circle-outline",
  "exclamationmark.triangle": "warning-outline", "exclamationmark.triangle.fill": "warning", play: "play-outline", "play.fill": "play", pause: "pause-outline",
  "pause.fill": "pause", "arrow.right": "arrow-forward", "arrow.left": "arrow-back", "arrow.up": "arrow-up", "arrow.down": "arrow-down",
  "arrow.clockwise": "refresh", "list.bullet": "list", bookmark: "bookmark-outline", "bookmark.fill": "bookmark", "chart.bar.fill": "stats-chart",
  "chart.bar": "stats-chart-outline", "chart.line.uptrend.xyaxis": "trending-up", "message.fill": "chatbubble", message: "chatbubble-outline", bolt: "flash-outline",
  "bolt.fill": "flash", flame: "flame-outline", "flame.fill": "flame", leaf: "leaf-outline", "leaf.fill": "leaf", "sun.max": "sunny-outline",
  "sun.max.fill": "sunny", moon: "moon-outline", "moon.fill": "moon", globe: "globe-outline", link: "link", folder: "folder-outline", "folder.fill": "folder",
};

exports.SymbolView = function SymbolView({ name, size: given, tintColor = "#007AFF", style, fallback, weight, scale, type, colors, resizeMode, animationSpec, ...rest }) {
  const { width, height } = StyleSheet.flatten(style) || {};
  // Without a size the symbol fills the view it is given.
  const sides = [width, height].filter((n) => typeof n === "number");
  const size = given ?? (sides.length ? Math.min(...sides) : 24);
  const symbol = name && typeof name === "object" ? name.ios : name;
  const glyph = Ionicons && Ionicons.glyphMap && GLYPHS[symbol];
  const label = `SF Symbol ${symbol}`;
  const mark = { ...rest, dataSet: { imitorStub: "sf-symbol" }, accessibilityLabel: rest.accessibilityLabel || label };
  const box = [{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style];
  if (glyph) return React.createElement(View, { ...mark, style: box }, React.createElement(Ionicons, { name: glyph, size, color: tintColor }));
  const material = name && typeof name === "object" && (name.web || name.android);
  if (material && symbols.SymbolView) return React.createElement(View, { ...mark, style: box }, React.createElement(symbols.SymbolView, { name: { web: material }, size, tintColor, weight }));
  if (fallback) return fallback;
  return React.createElement(View, { ...mark, style: [box, { borderWidth: 1, borderStyle: "dashed", borderColor: tintColor, borderRadius: 4 }] });
};
exports.unstable_getMaterialSymbolSourceAsync = async () => null;
