// expo-status-bar does nothing on the web. In a device frame its style colours the status bar drawn over the app.
const React = require("react");
const { StatusBar: Native } = require("./react-native.js");

const toBarStyle = (style) => {
  const dark = globalThis.__imitorDevice && globalThis.__imitorDevice.scheme() === "dark";
  if (style === "light" || (style === "inverted" && !dark)) return "light-content";
  if (style === "dark" || (style === "inverted" && dark)) return "dark-content";
  return "default";
};

exports.StatusBar = ({ style = "auto", hidden }) => React.createElement(Native, { barStyle: toBarStyle(style), hidden });
exports.setStatusBarStyle = (style) => Native.setBarStyle(toBarStyle(style));
exports.setStatusBarHidden = (hidden) => Native.setHidden(hidden);
exports.setStatusBarBackgroundColor = () => {};
exports.setStatusBarNetworkActivityIndicatorVisible = () => {};
exports.setStatusBarTranslucent = () => {};
