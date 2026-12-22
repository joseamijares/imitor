// Loaded into the `expo start` that `imitor dev` runs, before Expo's own code. An app with "web": { "output": "static" }
// makes Expo bundle it a second time for Node and render every page on the server. A phone does neither, and the frames
// drop that markup, so Expo is told "single": about half the bundling and memory. "server" stays, for its API routes.
// Where this finds nothing to change, `imitor dev` still works, only heavier.
const path = require("path");
const { createRequire } = require("module");

globalThis.__imitorOS = "web"; // what src/dev-transformer.cjs makes of EXPO_OS, for pages an app with "server" output renders here

try {
  const fromApp = createRequire(path.join(process.cwd(), "package.json"));
  const config = createRequire(fromApp.resolve("expo/bin/cli"))("@expo/config");
  const { getConfig } = config;
  Object.defineProperty(config, "getConfig", {
    configurable: true,
    enumerable: true,
    value: (...args) => {
      const found = getConfig(...args);
      if (found.exp && found.exp.web && found.exp.web.output === "static") found.exp.web = { ...found.exp.web, output: "single" };
      return found;
    },
  });
} catch {}
