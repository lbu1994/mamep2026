import { discoverPluginProjects } from "@mamep2026/e2e-fixtures/plugin-projects";
/**
 * Android E2E：真机 WebView + 原生 TCP 插件闭环。
 *
 * 与三端 e2e 的差异（本平台特有，已在验证记录中实测确认）：
 * - **不能用 logcat**：本机 vivo 设备 `adb logcat` 无输出（OEM 限制）→ 一律走 CDP；
 * - 通过 `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>` 暴露 WebView 调试口，
 *   由 Playwright `chromium.connectOverCDP` 驱动（不启动本地浏览器）；
 * - 应用重启后 devtools socket 名会变，故 forward 在 beforeAll 内动态解析；
 * - 需要真机 + USB 调试：无设备时本套件失败（不静默跳过，Android e2e 明确要求设备）。
 */
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  projects: [
    { name: "application" },
    ...discoverPluginProjects("android", import.meta.dirname),
  ],
  // 整个套件只安装一次 APK（见 global-setup.ts）。避免每个 spec 的 beforeAll 各自
  // 重装触发多次「未知来源安装」确认框（vivo/iQOO 每次 `adb install` 都会弹一次）。
  globalSetup: "./global-setup",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  // 动作/导航超时必须显式设置：Playwright 默认**无动作超时**，一旦定位器匹配不到
  // （如界面语言变化导致按钮名不匹配），用例会一直等到 test timeout——表象就是「卡住」。
  // 真机无线调试使用固定上限，以便快速失败并定位。
  use: {
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
  },
});
