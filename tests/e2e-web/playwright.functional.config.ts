import { defineConfig } from "@playwright/test";
import config from "./playwright.config";

// Timing measurements run in their own single-worker invocation.
export default defineConfig({
  ...config,
  // 4 worker 并行下首屏 hydration（worker 导入 + 工作区恢复）可超过默认 5s；
  // 与仓库既有的显式 15–30s 等待一致，只放宽断言等待，不改计时专项（timing 项目
  // 由独立命令单 worker 运行，仍使用基础配置的默认值）。
  expect: { timeout: 15_000 },
  projects:
    config.projects?.filter(
      (project) => !project.name?.startsWith("timing"),
    ) ?? [],
});
