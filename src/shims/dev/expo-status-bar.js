// expo-status-bar does nothing on the web. In a device frame its style colours the status bar drawn over the app.
const React = require("react");
const { useColorScheme } = require("react-native-web");
const { StatusBar: Native } = require("./react-native.js");

const scheme = () => (globalThis.__imitorDevice ? globalThis.__imitorDevice.scheme() : "light");
const toBarStyle = (style, appearance = scheme()) => {
  const dark = appearance === "dark";
  if (style === "light" || (style === "inverted" && !dark)) return "light-content";
  if (style === "dark" || (style === "inverted" && dark)) return "dark-content";
  return "default";
};

exports.StatusBar = ({ style = "auto", hidden }) => React.createElement(Native, { barStyle: toBarStyle(style, useColorScheme()), hidden });
exports.setStatusBarStyle = (style) => Native.setBarStyle(toBarStyle(style));
exports.setStatusBarHidden = (hidden) => Native.setHidden(hidden);
exports.setStatusBarBackgroundColor = () => {};
exports.setStatusBarNetworkActivityIndicatorVisible = () => {};
exports.setStatusBarTranslucent = () => {};
