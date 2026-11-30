// Keep production background scheduling when Playwright starts Electron.
const { app } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

for (const name of [
  "disable-background-timer-throttling",
  "disable-backgrounding-occluded-windows",
  "disable-renderer-backgrounding",
]) {
  app.commandLine.removeSwitch(name);
}

import(
  pathToFileURL(path.resolve(__dirname, "../../dist-electron/main.js")).href
).catch((error) => {
  console.error(error);
  app.exit(1);
});
