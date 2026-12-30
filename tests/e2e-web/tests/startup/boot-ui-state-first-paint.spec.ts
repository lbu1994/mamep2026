import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
/**
 * 外壳界面状态「首帧即持久化值」e2e（mockTransport=1，浏览器端）。
 *
 * `.ant-layout-sider` / 已打开 Tab / 底部面板等**工作区派生**的界面状态必须在首帧直接
 * 使用持久化值。启动骨架覆盖 Host 装配与工作区完整恢复；外壳和表格分阶段提交，
 * 本用例记录“完整可交互外壳”首次出现时的状态。
 *
 * 验证：构造一组全非默认状态（多表 + 多行 + 活动 Tab + 侧栏折叠或拖宽 + 底部面板
 * 隐藏或拖高 + 活动底部页签），记录外壳首次出现时的快照，与刷新前稳定态快照比对。
 *
 * 全程无 console 错误。
 */
import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

/** 外壳快照读取表达式（**单一事实源**）：测试侧 `page.evaluate(string)`、记录器内嵌复用。 */
const SHELL_SNAPSHOT_EXPRESSION = `(() => {
  const sider = document.querySelector(".ant-layout-sider");
  const bottom = document.querySelector(".workspace--docked .bottom-panel");
  const round = (value) => Math.round(value);
  const activeTab = document.querySelector(
    ".workspace-tabs .ant-tabs-tab-active .sheet-tab__label",
  );
  const activeBottom = bottom?.querySelector(".ant-tabs-tab-active") ?? null;
  const rowCountNode = document.querySelector(
    ".register-table-tabs .ant-tabs-content-active [data-row-count]",
  );
  return {
    sidebarCollapsed:
      sider === null,
    sidebarWidth: sider === null ? null : round(sider.getBoundingClientRect().width),
    sheetItems: document.querySelectorAll(".sheet-sidebar .sheet-item").length,
    tabCount: document.querySelectorAll(".workspace-tabs .ant-tabs-tab").length,
    activeTabLabel: activeTab === null ? "" : activeTab.textContent.trim(),
    rows: document.querySelectorAll(
      // 仅统计**活动面板**的行数：antd Tabs 的其余面板在首次激活前不挂载（懒挂载是预期行为，
      // 不是闪烁）——按全量统计会把「未挂载」误判为首帧差异。
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody .ant-table-row",
    ).length,
    // 逻辑行数（工具栏 status 的 data-row-count）：不受虚拟滚动挂载行数与
    // 底部面板挂载时机影响，用于判断活动表的行数据是否已按持久化值就位。
    dataRowCount:
      rowCountNode === null
        ? null
        : Number(rowCountNode.getAttribute("data-row-count")),
    bottomCollapsed: document.querySelector(".panel-launcher:not([hidden])") !== null,
    bottomHeight: bottom === null ? null : round(bottom.getBoundingClientRect().height),
    activeBottomTabLabel:
      activeBottom === null ? "" : activeBottom.textContent.trim(),
  };
})()`;

/**
 * 首帧记录器：外壳首次出现时的快照 + 是否经过启动骨架。
 * 底栏隐藏时不挂载面板，直接检查悬浮按钮和可用空间。
 */
const RECORDER_SCRIPT = `(() => {
  const record = { shellAtFirstAppearance: null, sawSkeleton: false };
  window.__mamepShellBoot = record;
  const readShell = () => ${SHELL_SNAPSHOT_EXPRESSION};
  let pollTimer = 0;
  const capture = () => {
    if (document.querySelector(".app-startup") !== null) record.sawSkeleton = true;
    if (record.shellAtFirstAppearance !== null) return;
  // 主壳先提交，寄存器表在下一帧挂载；记录“完整可交互外壳”首次出现的快照。
  if (document.querySelector('[data-startup-hydrated="true"]') === null) return;
    record.shellAtFirstAppearance = readShell();
    window.clearInterval(pollTimer);
  };
  const start = () => {
    if (document.documentElement === null) {
      setTimeout(start, 0);
      return;
    }
    capture();
    new MutationObserver(capture).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    // MutationObserver 在极快提交下可能与导航生命周期竞争；16ms 轮询只用于
    // 捕获首次完整外壳，命中后立即停止。
    pollTimer = window.setInterval(capture, 16);
  };
  start();
})();`;

interface ShellSnapshot {
  sidebarCollapsed: boolean | null;
  sidebarWidth: number | null;
  sheetItems: number;
  tabCount: number;
  activeTabLabel: string;
  rows: number;
  dataRowCount: number | null;
  bottomCollapsed: boolean | null;
  bottomHeight: number | null;
  activeBottomTabLabel: string;
}

interface ShellBootRecord {
  shellAtFirstAppearance: ShellSnapshot | null;
  sawSkeleton: boolean;
}

/**
 * 逐字段比对首帧快照与稳定态快照（含 `bottomHeight`，严格相等）。
 *
 * 底部面板在首帧之后才挂载（`MamepApp` 的 `bottomPanelReady`），此时 Splitter 的容器尺寸
 * 已测量完成，首次出现即为受控 `size`。曾记录的首帧沉降（280 → 239 → 280，见 416d6ba）
 * 来自底部面板与 Splitter 同帧挂载的旧结构；现结构下未复现，故不再使用容差掩盖。
 */
function expectShellStateMatch(
  actual: ShellSnapshot | null,
  expected: ShellSnapshot,
  options: { ignoreVirtualRowCount?: boolean } = {},
): void {
  if (actual === null) throw new Error("shell never appeared");
  const { rows: actualRows, ...actualRest } = actual;
  const { rows: expectedRows, ...expectedRest } = expected;
  expect(actualRest).toEqual(expectedRest);
  if (!options.ignoreVirtualRowCount) {
    expect(actualRows).toBe(expectedRows);
  }
}

async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
  return errors;
}

/** 读取当前外壳快照（与记录器同一份表达式）。 */
function readShellSnapshot(page: Page): Promise<ShellSnapshot> {
  return page.evaluate(SHELL_SNAPSHOT_EXPRESSION) as Promise<ShellSnapshot>;
}

function readShellBootRecord(page: Page): Promise<ShellBootRecord> {
  return page.evaluate(
    () =>
      (window as unknown as { __mamepShellBoot: ShellBootRecord })
        .__mamepShellBoot,
  );
}

async function dragSidebarRight(page: Page, offset: number): Promise<void> {
  const dragger = page.locator(".sidebar-panel__resize").first();
  const box = await dragger.boundingBox();
  if (box === null) throw new Error("sidebar resize handle missing");
  const startX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  await page.mouse.move(startX, centerY);
  await page.mouse.down();
  await page.mouse.move(startX + offset, centerY, { steps: 10 });
  await page.mouse.up();
}

async function dragBottomPanelUp(page: Page, offset: number): Promise<void> {
  const dragger = page.locator(".bottom-panel__resize").first();
  const box = await dragger.boundingBox();
  if (box === null) throw new Error("bottom panel resize handle missing");
  const centerX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(centerX, startY);
  await page.mouse.down();
  await page.mouse.move(centerX, startY - offset, { steps: 5 });
  await page.mouse.up();
}

/** 经侧边栏分组「+」新建一张保持寄存器表（新表默认打开并成为活动表）。
 * 注意：核心组（holding-register）的「＋」aria-label 是 "New Table"；基础表/插件组用组标题。 */
async function addHoldingSheet(page: Page): Promise<void> {
  await addHoldingTable(page);
}

async function addRow(page: Page): Promise<void> {
  await page.keyboard.press("Control+i");
}

async function toggleSidebar(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: "Toggle sidebar" })
    .first()
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".sheet-sidebar")).toHaveCount(0);
}

async function collapseBottomPanel(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: "Hide panel" })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".bottom-panel")).toBeHidden();
  await expect(page.getByRole("button", { name: "Expand panel" })).toBeVisible();
}

/** 切换底部面板活动页签（未折叠时点击即生效）。 */
async function selectBottomTab(page: Page, name: string): Promise<void> {
  await page.locator(".bottom-panel").getByRole("tab", { name }).click();
  await expect(
    page.locator(".bottom-panel .ant-tabs-tab-active"),
  ).toContainText(name);
}

test("多表 / 活动 Tab / 行数据：刷新后外壳首帧即持久化状态", async ({
  page,
}) => {
  const errors = await openApp(page);
  // Add two holding tables and leave the third active with seven rows.
  await addRow(page);
  await addRow(page);
  await addHoldingSheet(page);
  await addHoldingSheet(page);
  await addRow(page);
  await addRow(page);
  await expect(page.locator(".workspace-tabs .ant-tabs-tab")).toHaveCount(
    3,
  );

  // 等自动保存（IndexedDB 防抖 500ms）落盘后取「稳定态」快照。
  await waitForAutosave(page);
  const settled = await readShellSnapshot(page);
  expect(settled.tabCount).toBe(3);
  expect(settled.rows).toBeGreaterThan(0);

  await page.addInitScript(RECORDER_SCRIPT);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);

  const record = await readShellBootRecord(page);
  // 外壳首现必须晚于启动骨架（骨架窗口覆盖工作区加载）。
  expect(record.sawSkeleton).toBe(true);
  if (record.shellAtFirstAppearance === null) {
    const diagnostics = await page.evaluate(() => ({
      header: document.querySelector(".mamep-header") !== null,
      sider: document.querySelector(".ant-layout-sider") !== null,
      hydrated: [...document.querySelectorAll("[data-startup-hydrated]")].map(
        (element) => element.getAttribute("data-startup-hydrated"),
      ),
    }));
    throw new Error(
      `shell recorder did not settle: ${JSON.stringify(diagnostics)}`,
    );
  }
  // 关键断言（红 / 绿分界）：外壳首现快照 == 刷新前稳定态快照（无「先默认后切换」）。
  // 不比较虚拟 DOM 行数：底部面板在表格首帧之后才挂载，表格可用高度（进而虚拟挂载行数）
  // 在首帧与稳定态之间会变化；行数据是否就位改由逻辑行数 dataRowCount 判定。
  expectShellStateMatch(record.shellAtFirstAppearance, settled, {
    ignoreVirtualRowCount: true,
  });
  // 显式复核（避免「两边都错成一样」的假绿）。
  expect(record.shellAtFirstAppearance?.tabCount).toBe(3);
  expect(record.shellAtFirstAppearance?.activeTabLabel).toBe(
    settled.activeTabLabel,
  );
  expect(settled.dataRowCount).toBeGreaterThan(0);
  expect(record.shellAtFirstAppearance?.dataRowCount).toBe(
    settled.dataRowCount,
  );

  expect(errors).toEqual([]);
});

test("侧栏折叠和底栏隐藏刷新后首帧即生效，展开恢复上次页签和高度", async ({
  page,
}) => {
  const errors = await openApp(page);
  await addHoldingSheet(page);
  await addRow(page);
  await addRow(page);
  await dragBottomPanelUp(page, 80);
  await selectBottomTab(page, "Comm Log");
  const savedHeight = (await readShellSnapshot(page)).bottomHeight;
  expect(savedHeight).toBeGreaterThan(144);
  await collapseBottomPanel(page);
  await toggleSidebar(page);
  await expect(page.locator(".sheet-sidebar")).toHaveCount(0);

  await waitForAutosave(page);
  const settled = await readShellSnapshot(page);
  expect(settled.sidebarCollapsed).toBe(true);
  expect(settled.bottomCollapsed).toBe(true);
  expect(settled.bottomHeight).toBeNull();

  await page.addInitScript(RECORDER_SCRIPT);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);

  const record = await readShellBootRecord(page);
  expect(record.sawSkeleton).toBe(true);
  expectShellStateMatch(record.shellAtFirstAppearance, settled);
  // 显式复核（避免「两边都错成一样」的假绿）。
  expect(record.shellAtFirstAppearance?.sidebarCollapsed).toBe(true);
  expect(record.shellAtFirstAppearance?.bottomCollapsed).toBe(true);
  // The initial holding table and the newly added table both remain open.
  expect(record.shellAtFirstAppearance?.tabCount).toBe(2);
  expect(record.shellAtFirstAppearance?.bottomHeight).toBeNull();
  await expect(page.locator(".bottom-panel, .bottom-panel__resize")).toHaveCount(0);
  await page.getByRole("button", { name: "Expand panel" }).click();
  await expect(page.locator(".bottom-panel .ant-tabs-tab-active")).toContainText("Comm Log");
  await expect.poll(async () => (await readShellSnapshot(page)).bottomHeight).toBe(savedHeight);

  expect(errors).toEqual([]);
});

test("侧栏宽度 / 底部面板高度：刷新后首帧即持久化值", async ({ page }) => {
  const errors = await openApp(page);
  const initialHeight = (await readShellSnapshot(page)).bottomHeight;
  expect(initialHeight).not.toBeNull();
  await dragSidebarRight(page, 60);
  await dragBottomPanelUp(page, 80);

  await waitForAutosave(page);
  const settled = await readShellSnapshot(page);
  // 拖拽确实改变了尺寸（否则断言无意义）。
  expect(settled.sidebarWidth).toBeGreaterThan(180);
  expect(settled.bottomHeight).toBeGreaterThan((initialHeight ?? 0) + 40);

  await page.addInitScript(RECORDER_SCRIPT);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);

  const record = await readShellBootRecord(page);
  expect(record.sawSkeleton).toBe(true);
  expectShellStateMatch(record.shellAtFirstAppearance, settled, {
    // 虚拟表实际挂载行数会随底部面板高度和浏览器滚动条测量上下浮动 1 行；
    // 本用例验证尺寸持久化，不比较虚拟 DOM 行数。
    ignoreVirtualRowCount: true,
  });
  // 侧栏宽度首帧即精确到位（Splitter 水平方向的受控 size 首帧生效）。
  expect(record.shellAtFirstAppearance?.sidebarWidth).toBe(
    settled.sidebarWidth,
  );

  expect(errors).toEqual([]);
});

for (const width of [1600, 390]) {
  test(`启动时品牌只随正式侧栏显示（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // 暂缓完整界面模块，确定性检查用户在慢速加载时看到的首屏。
    const appModule = /\/MamepApp-[^/]+\.js$/;
    let releaseModule!: () => void;
    const moduleReady = new Promise<void>((resolve) => {
      releaseModule = resolve;
    });
    await page.route(appModule, async (route) => {
      await moduleReady;
      await route.continue();
    });
    try {
      await Promise.all([
        page.waitForRequest(appModule),
        page.goto(BASE_URL, { waitUntil: "commit" }),
      ]);
      const loading = page.getByTestId("app-startup");
      await expect(loading).toBeVisible();
      await expect(loading).toHaveText("Starting…");
      await expect(loading.locator("svg, img")).toHaveCount(0);
      await expect(page.locator(".sheet-sidebar")).toHaveCount(0);
    } finally {
      releaseModule();
    }
    await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible();
    await expect(page.getByTestId("app-startup")).toHaveCount(0);
    const brand = page.locator(".sheet-sidebar__head");
    if (width === 390) {
      await expect(brand).toHaveCount(0);
      await page.getByRole("button", { name: "Open table list" }).click();
    }
    const icon = brand.locator(".sheet-sidebar__mark svg");
    await expect(icon).toBeVisible();
    const favicon = await page.locator('link[rel="icon"]').evaluate(async (link: HTMLLinkElement) => {
      const response = await fetch(link.href);
      if (!response.ok) throw new Error(`favicon: ${response.status}`);
      return response.text();
    });
    // 比较波形、分隔线和三个按键，避免内外图标在后续调整中分叉。
    const glyphs = await icon.evaluate((element, source) => {
      const fixed = new DOMParser().parseFromString(source, "image/svg+xml");
      const paths = (root: ParentNode) => Array.from(root.querySelectorAll("path"), (path) =>
        ["d", "transform", "stroke-width", "stroke-opacity"].map((key) => path.getAttribute(key)),
      );
      return {
        fill: fixed.querySelector("rect")?.getAttribute("fill"),
        fixed: paths(fixed),
        themed: paths(element),
      };
    }, favicon);
    expect(glyphs.fill).toBe("#1E88A8");
    expect(glyphs.fixed).toHaveLength(3);
    expect(glyphs.themed).toEqual(glyphs.fixed);
    await expect(icon).toHaveCSS("stroke", "rgb(255, 255, 255)");
    await expect(brand.locator("strong")).toHaveText("MAMEP 2026");
  });
}
