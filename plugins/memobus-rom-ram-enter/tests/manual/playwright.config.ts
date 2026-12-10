import { defineConfig } from "@playwright/test";

/**
 * 人工验证用配置：连接已经运行的 `pnpm dev:slave`（默认 5173），
 * 不启动自己的 webServer，浏览器可见并放慢操作，便于观察安装过程。
 */
export default defineConfig({
  testDir: ".",
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.MAMEP_DEV_URL ?? "http://localhost:5173",
    headless: false,
    channel: "msedge",
    viewport: { width: 1440, height: 900 },
    launchOptions: { slowMo: 700 },
    trace: "off",
  },
});
