import { discoverPluginProjects } from "@mamep2026/e2e-fixtures/plugin-projects";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  projects: [
    { name: "application" },
    ...discoverPluginProjects("winform", import.meta.dirname),
  ],
  // 每个用例都要启动并关闭真实 WinForm/WebView2；连续运行时 Windows
  // 回收宿主进程和浏览器数据目录会出现短暂抖动，60 秒不足以覆盖这段
  // 正常生命周期。交互断言的 actionTimeout 仍保持 10 秒。
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: { actionTimeout: 10_000, navigationTimeout: 15_000 },
});
