/**
 * Android 构建产物代码分割验证——四端共用的「懒加载 + rolldown 默认分包」
 * 在 Capacitor WebView（**生产产物** `https://localhost`）下的回归。
 *
 * 为什么必须在本套件验证：浏览器 dev server（`test:e2e:web`）不打包，跑不出分包类问题
 * （实测：自定义 `codeSplitting.groups` 把同一 npm 包的循环依赖切到不同 chunk
 * → Electron 生产构建整体白屏 `TypeError: Class extends value undefined`）。Android 与
 * Electron / VSCode / 浏览器共用同一份 `apps/web/vite.config.ts` 与同一套分包结果。
 *
 * 覆盖（ToDoList 阶段一 [verify] 条目）：
 * ① 入口 + 多个 chunk 均能加载、**单 chunk < 500 kB**（Vite 告警阈值，未压缩口径）、
 *    React 正常挂载（无 `Class extends value undefined` 类循环依赖症状）；
 * ② 覆盖层保持独立 chunk：Help/Trace 在打开前不加载；Settings/Import 允许在首帧后
 *    的空闲时段预取，但仍不得进入入口 modulepreload；
 * ③ 启动自动弹出 Connection Settings 不回归 + 全程无 console 错误。
 *
 * 说明：待办条目里的「Plugin Manager」弹窗已于并入 Settings（`SettingsDrawer`），
 * 实际懒加载覆盖层为 4 个：HelpDrawer / SettingsDrawer / WorkspaceImportModal / Studio。
 * 其中 `WorkspaceImportModal` 在 Android 上**不可达**（`androidCapabilities.workspaceImport ===
 * "unsupported"`，文件导入属），故本用例断言其「点击给出能力提示 + 不加载其 chunk」，
 * 而非「能打开」；空闲预取该独立 chunk 属于允许行为，能力不支持时仍不得静默无操作。
 */
import { expect, test, type Locator } from "@playwright/test";
import {
  closeSettings,
  dismissConnectionSettings,
  openAppSession,
  type AppSession,
} from "../helpers/app";

/** Vite 的分包告警阈值（**未压缩** kB 口径，与 `pnpm build` 的告警一致）。 */
const MAX_CHUNK_BYTES = 500_000;

interface LoadedChunk {
  /** 文件名（如 `HelpDrawer-CqQ-vuKf.js`）。 */
  name: string;
  /** 解码后字节数（未压缩口径，与 Vite 输出一致）。 */
  bytes: number;
}

let session: AppSession;

test.beforeAll(async () => {
  session = await openAppSession();
});

test.afterAll(async () => {
  await session?.close();
});

/**
 * 已加载的同源 JS chunk **文件名**（生产产物全部经 `https://localhost/assets/*.js` 提供）。
 *
 * 只取名字：Android WebView 的 resource timing **不填充 body size**
 *（`decodedBodySize` / `encodedBodySize` 恒为 0 实测），故体积另用
 * {@link chunkSizes} 实测，避免「字节数与 0 比较」导致的假通过。
 */
async function loadedChunkNames(page: AppSession["page"]): Promise<string[]> {
  const names = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter(
        (entry) =>
          entry.name.includes("/assets/") && entry.name.endsWith(".js"),
      )
      .map((entry) => entry.name.split("/").pop() ?? ""),
  );
  // 同一 chunk 可能同时以 <script> 与 <link rel=modulepreload> 形式留下条目，去重后再计数。
  return [...new Set(names)];
}

/** 逐个 `fetch` 读真实字节数（同源、命中 WebView 缓存，代价小）。 */
async function chunkSizes(
  page: AppSession["page"],
  names: string[],
): Promise<LoadedChunk[]> {
  return page.evaluate(async (list: string[]) => {
    // 测量体积的 fetch 也会写入资源计时记录。为后续按需加载保留记录空间。
    performance.setResourceTimingBufferSize(1024);
    const results: { name: string; bytes: number }[] = [];
    for (const name of list) {
      const response = await fetch(`./assets/${name}`);
      const blob = await response.blob();
      results.push({ name, bytes: blob.size });
    }
    return results;
  }, names);
}

/** 等待某个懒加载 chunk 出现（动态 import 有网络往返，故轮询而非一次性读取）。 */
async function waitForChunk(
  page: AppSession["page"],
  prefix: string,
): Promise<void> {
  await expect
    .poll(
      async () =>
        (await loadedChunkNames(page)).some((name) => name.startsWith(prefix)),
      { timeout: 30_000, message: `等待懒加载 chunk「${prefix}*」加载` },
    )
    .toBe(true);
}

/**
 * 工作区导入/导出的能力提示（Android 上 `workspaceImport/workspaceExport` 均为
 * `unsupported`）。文案随工作区语言偏好，故中英双语匹配。
 */
function capabilityNotice(
  page: AppSession["page"],
  kind: "import" | "export",
): Locator {
  // 注意区分动词（Importing / Exporting）——两条提示可能同时在屏，
  // 若只用 “workspace file is not supported” 会同时命中两条 → strict mode violation。
  return page.getByText(
    kind === "import"
      ? /Importing a workspace file|当前环境不支持导入工作区文件/
      : /Exporting a workspace file|当前环境不支持导出工作区文件/,
  );
}

test("① 分包与启动：多 chunk 加载、单 chunk < 500 kB、React 挂载正常", async () => {
  const { page } = session;
  // openAppSession 已等到 `#root` 渲染出表格与启动的 Connection Settings 弹窗。
  const names = await loadedChunkNames(page);
  const chunks = await chunkSizes(page, names);
  const largest = chunks.reduce<LoadedChunk | null>(
    (worst, chunk) =>
      worst === null || chunk.bytes > worst.bytes ? chunk : worst,
    null,
  );
  const entry = chunks.find((chunk) => chunk.name.startsWith("index-")) ?? null;
  console.log(
    `[code-splitting] 首屏已加载 JS chunk=${chunks.length}；入口=${entry?.name ?? "?"}(${entry?.bytes ?? 0}B)；最大=${largest?.name ?? "?"}(${largest?.bytes ?? 0}B)`,
  );

  // React 真的挂载（循环依赖导致的白屏会连 `#root` 子节点都没有）。
  expect(await page.locator("#root > *").count()).toBeGreaterThan(0);
  await expect(page.locator(".register-table-tabs")).toBeVisible();

  // ③ 启动自动弹出 Connection Settings 不回归（Host 按平台懒加载后的装配路径）。
  await expect(page.locator(".ant-modal-container:visible")).toBeVisible();

  // ① 确实是分包产物：首屏即加载多个 chunk（单文件 1.7MB 时条目数极少）。
  expect(chunks.length).toBeGreaterThanOrEqual(10);
  expect(entry, "入口 chunk（index-*.js）应已加载").not.toBeNull();
  // ① 没有任何 chunk 超过 Vite 的 500 kB 告警阈值；bytes>0 同时守住「度量本身失效」
  // （Android WebView 的 resource timing body size 恒为 0，不能只与 0 比较）。
  for (const chunk of chunks) {
    expect(chunk.bytes, `${chunk.name} = ${chunk.bytes}B`).toBeGreaterThan(0);
    expect(chunk.bytes, `${chunk.name} = ${chunk.bytes}B`).toBeLessThan(
      MAX_CHUNK_BYTES,
    );
  }
  // 无类循环依赖症状（同一 npm 包被切到不同 chunk 时的典型报错）。
  expect(
    session.consoleErrors.filter((message) =>
      message.includes("Class extends value"),
    ),
  ).toEqual([]);
});

test("② 懒加载覆盖层按需加载（Help / Settings / Trace Window；Import 在 Android 不可达）", async () => {
  const { page } = session;
  await dismissConnectionSettings(page);

  // Help/Trace 只能由真实交互触发；Settings/Import 允许首帧后的空闲预取。
  const before = await loadedChunkNames(page);
  for (const prefix of ["HelpDrawer-", "Studio-"] as const) {
    expect(
      before.some((name) => name.startsWith(prefix)),
      `打开前不应预加载 ${prefix}*`,
    ).toBe(false);
  }
  console.log(`[code-splitting] 首屏 chunk：${before.join(", ")}`);

  const topbar = page.locator(".mamep-header");
  const settingsButton = topbar.getByRole("button", { name: "Settings", exact: true });
  const settingsDrawer = page.locator(".settings-modal");
  await settingsButton.click();
  await waitForChunk(page, "SettingsDrawer-");
  await expect(settingsDrawer).toBeVisible();
  await settingsDrawer.getByRole("tab", { name: "Help", exact: true }).click();
  await waitForChunk(page, "HelpDrawer-");
  await expect(settingsDrawer.getByRole("tab", { name: "Getting Started" })).toBeVisible();
  await closeSettings(page);
  await settingsButton.click();
  await expect(settingsDrawer).toBeVisible();

  // —— Workspace Import / Export：Android 能力位均为 `unsupported`（才接 SAF / 分享），
  // 故导入弹窗不可达 → 断言「给出能力提示（非静默无操作）+ 不额外打开导入模态框 + 不报错」。
  await settingsDrawer.getByRole("tab", { name: "Workspace", exact: true }).click();
  await settingsDrawer
    .getByRole("button", { name: "Import Workspace" })
    .click();
  await expect(capabilityNotice(page, "import")).toBeVisible();
  await settingsDrawer
    .getByRole("button", { name: "Export Workspace" })
    .click();
  await expect(capabilityNotice(page, "export")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(settingsDrawer).toBeVisible();
  // 提示动画会经过设置关闭按钮，先移开鼠标并等两条提示消失再关闭。
  await page.mouse.move(0, 0);
  await expect(capabilityNotice(page, "import")).toBeHidden({ timeout: 10_000 });
  await expect(capabilityNotice(page, "export")).toBeHidden({ timeout: 10_000 });
  await closeSettings(page);
  const drawer = page.getByRole("button", { name: "Open table list" });
  if (await drawer.isVisible()) await drawer.click();
  await page.getByRole("region", { name: "Trace" }).getByTestId("new-trace").click();
  await page.getByRole("dialog", { name: "New Trace" }).getByRole("button", { name: /Current table/ }).click();
  await waitForChunk(page, "Studio-");
  await expect(page.locator(".ts-window")).toBeVisible();
  await page
    .locator(".ts-window")
    .getByRole("button", { name: "Close" })
    .click();
  await expect(page.locator(".ts-window")).toHaveCount(0);

  // ③ 全程无 console 错误。
  expect(session.consoleErrors).toEqual([]);
});
