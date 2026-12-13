import { discoverPluginProjects } from "@mamep2026/e2e-fixtures/plugin-projects";
import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";

function resolveEdgeExecutable(): string | undefined {
  const candidates = [
    process.env.MAMEP_EDGE_PATH,
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    process.env["PROGRAMFILES(X86)"]
      ? join(
          process.env["PROGRAMFILES(X86)"],
          "Microsoft/Edge/Application/msedge.exe",
        )
      : undefined,
    process.env["ProgramFiles(x86)"]
      ? join(
          process.env["ProgramFiles(x86)"],
          "Microsoft/Edge/Application/msedge.exe",
        )
      : undefined,
    process.env.PROGRAMFILES
      ? join(process.env.PROGRAMFILES, "Microsoft/Edge/Application/msedge.exe")
      : undefined,
    process.env.ProgramFiles
      ? join(process.env.ProgramFiles, "Microsoft/Edge/Application/msedge.exe")
      : undefined,
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "Microsoft/Edge/Application/msedge.exe")
      : undefined,
    "/usr/bin/microsoft-edge",
    "/usr/bin/microsoft-edge-stable",
  ];
  return candidates.find(
    (candidate): candidate is string =>
      candidate !== undefined && existsSync(candidate),
  );
}

// 依赖页面计时、首帧、事件时序或共享落盘文件的用例：只在 timing 项目中单 worker 运行，
// 避免与其他用例争抢 CPU 而产生偶发超时或误判。
const TIMING_SENSITIVE_SPEC =
  /(?:register-table-1000-perf|interaction-performance|data-polling-lifecycle|boot-ui-state-first-paint|boot-preferences|plugin-theme-color-first-paint)\.spec\.ts$/;

// 浏览器端 E2E：使用系统 Edge（channel: msedge），不下载 Chromium。
const edgeExecutable = resolveEdgeExecutable();
const port = Number(process.env.MAMEP_E2E_PORT ?? 5173);
export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  fullyParallel: true,
  // 8 核开发机上留出余量给 Edge 与 Vite 预览服务；timing 项目由 test:timing 以 --workers=1 覆盖。
  workers: Number(process.env.MAMEP_E2E_WEB_WORKERS ?? 4),
  reporter: [["list"]],
  projects: [
    ...discoverPluginProjects("web", import.meta.dirname).map((project) => ({
      ...project,
      // 插件目录内的 timing 敏感用例由下面的独立 project 单 worker 执行。
      testIgnore: TIMING_SENSITIVE_SPEC,
    })),
    {
      name: "timing-example-theme",
      testDir: join(
        import.meta.dirname,
        "../../plugins/example-theme/tests/e2e/web",
      ),
      testMatch: TIMING_SENSITIVE_SPEC,
    },
    { name: "functional", testIgnore: TIMING_SENSITIVE_SPEC },
    { name: "timing", testMatch: TIMING_SENSITIVE_SPEC },
  ],
  use: {
    ...(edgeExecutable === undefined
      ? { channel: "msedge" as const }
      : { launchOptions: { executablePath: edgeExecutable } }),
    viewport: { width: 1600, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    // 使用 e2e 生产构建 + vite preview：避免 dev 冷启动与按需转换；测试门控（mock 传输等）
    // 由 --mode e2e 保留。每次运行重新构建，不复用可能过期的预览进程。
    command: `pnpm --filter @mamep2026/web build:e2e && pnpm --dir ../../apps/web exec vite preview --outDir dist-e2e --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
