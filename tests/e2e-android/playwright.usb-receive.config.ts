import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** Dedicated hardware entry: missing configuration or hardware is a failure. */
export default defineConfig({
  ...base,
  globalSetup: "./usb-receive-setup",
  testMatch: "**/usb-receive.spec.ts",
  testIgnore: [],
  retries: 0,
  use: { ...base.use, trace: "retain-on-failure" },
});
