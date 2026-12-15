import { definePlugin } from "@mamep2026/plugin-api/sdk";
export const EXAMPLE_PANEL_PLUGIN_ID = "example-panel";
export const examplePanelManifest = definePlugin({
  id: "example-panel",
  name: "Example Panel",
  version: "0.0.0",
  apiVersion: "0.0",
  description: "An isolated panel and a settings page.",
  author: "Mamep2026 Team",
  platform: {
    web: true,
    node: false,
  },
  requiredCapabilities: [],
  permissions: ["ui-contribution", "storage"],
  contributes: {
    panels: [
      {
        id: "overview",
        title: {
          "en-US": "Example Panel",
          "zh-CN": "示例面板",
        },
        entry: "page.js",
      },
    ],
    settingsPages: [
      {
        id: "options",
        title: {
          "en-US": "Panel preferences",
          "zh-CN": "面板偏好",
        },
        entry: "page.js",
      },
    ],
  },
});
export const manifest = examplePanelManifest;
