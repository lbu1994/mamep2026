import { defineConfig } from "@playwright/test";
import config from "./playwright.config";

// Timing measurements run in their own single-worker invocation.
export default defineConfig({
  ...config,
  projects:
    config.projects?.filter((project) => project.name !== "timing") ?? [],
});
