import { discoverPluginProjects } from "@mamep2026/e2e-fixtures/plugin-projects";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  projects: [
    { name: "application" },
    ...discoverPluginProjects("winform", import.meta.dirname),
  ],
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { actionTimeout: 10_000, navigationTimeout: 15_000 },
});
