/**
 * 1000 行寄存器表性能验收（mockTransport=1，真实系统 Edge）。
 *
 * 覆盖：
 * - 普通表启用虚拟滚动：1000 行首屏可交互、跳转末尾、单元格编辑、选择、新增、
 *   标签页切换与 IndexedDB 自动保存；
 * - 范围行/位明细 tree 数据经 antd v6 扁平化后继续虚拟渲染：1000 个父行仍可
 *   滚动，展开派生行不阻断交互；
 * - 行高、行键与显示数据一致，离屏行 DOM 数量有界；
 * - 多次滚动/切页后 GC 后堆与 DOM 节点无明显长期增长。
 *
 * 性能数据写入 Playwright 附件；普通单元格 Event Timing 中位数固定验收 ≤100ms。
 * 首屏采用 5s 开发环境灾难阈值并记录实际值，生产 3s 目标由独立构建基线约束。
 */
import type { Page, TestInfo } from "@playwright/test";
import { expect, test } from "../fixtures";

test.describe.configure({ timeout: 90_000 });

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;
const ROW_COUNT = 1000;
const DESKTOP_ROW_HEIGHT = 45;
const CELL_COMMIT_BUDGET_MS = 100;
// dev server + React StrictMode 的实验室噪声高于生产目标；用例记录该值，
// 并以 5s 捕获“基本不可交互”的灾难性回归。生产性能门禁由独立基线任务约束。
const FIRST_INTERACTIVE_BUDGET_MS = 5000;
const TREE_EXPAND_BUDGET_MS = 1000;
const TREE_INTERACTION_LONG_TASK_BUDGET_MS = 500;

// Fixed columns in this UI have fixed widths; they are not pinned to the viewport.
async function resizeWithFixedColumns(page: Page): Promise<number> {
  const header = activeWorkspace(page).locator(".ant-table-thead");
  const fixed = header.locator("th").filter({ hasText: /^No$/ }).first();
  const name = header
    .locator("th")
    .filter({ hasText: /^Name$/ })
    .first();
  const fixedWidth = await fixed.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  await expect(fixed.locator(".react-resizable-handle")).toHaveCount(0);
  const before = await name.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  const handle = name.locator(".react-resizable-handle");
  const box = await handle.boundingBox();
  if (box === null) throw new Error("Missing Name resize handle");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await expect
    .poll(() =>
      name.evaluate((element) => element.getBoundingClientRect().width),
    )
    .toBeGreaterThan(before + 60);
  expect(
    Math.abs(
      (await fixed.evaluate(
        (element) => element.getBoundingClientRect().width,
      )) - fixedWidth,
    ),
  ).toBeLessThanOrEqual(1);
  return name.evaluate((element) => element.getBoundingClientRect().width);
}

interface StoredRow {
  rowId: string;
  order: number;
  name: string;
  comment: string;
  addressDraft: string;
  addressValue: number | null;
  registerCount: number;
  dataType: string;
  pollingEnabled: boolean;
  cellText: string;
  registerValues: number[] | null;
  registers: Array<{
    name: string;
    comment: string;
    dataType: string;
  }> | null;
  bitComments: Array<string[] | null> | null;
  bitNames: Array<string[] | null> | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredSheet {
  sheetId: string;
  name: string;
  order: number;
  open: boolean;
  rows: StoredRow[];
  [key: string]: unknown;
}

interface StoredWorkspace {
  activeSheetId: string | null;
  sheets: StoredSheet[];
  [key: string]: unknown;
}

interface BrowserPerfState {
  firstInteractiveAt: number | null;
  longTasks: Array<{ startTime: number; duration: number }>;
}

interface CdpPerformanceMetric {
  name: string;
  value: number;
}

function mainSheet(workspace: StoredWorkspace): StoredSheet {
  const sheet = workspace.sheets[0];
  if (sheet === undefined) throw new Error("seeded workspace has no sheet");
  return sheet;
}

function rowName(prefix: string, index: number): string {
  return `Perf ${prefix} ${String(index + 1).padStart(4, "0")}`;
}

function rowId(prefix: string, index: number): string {
  return `perf-${prefix}-${String(index + 1).padStart(4, "0")}`;
}

function rowData(index: number): string {
  return (index % 0x10000).toString(16).padStart(4, "0").toUpperCase();
}

/** 构造普通 1000 行；每行 Name/Address/Data 有可交叉校验的唯一组合。 */
function buildRows(prefix: string, count: number): StoredRow[] {
  const now = Date.now();
  return Array.from({ length: count }, (_, index) => ({
    rowId: rowId(prefix, index),
    order: index + 1,
    name: rowName(prefix, index),
    comment: "",
    addressDraft: String(index),
    addressValue: index,
    registerCount: 1,
    dataType: "hex",
    pollingEnabled: false,
    cellText: rowData(index),
    registerValues: [index],
    registers: null,
    bitComments: null,
    bitNames: null,
    createdAt: now,
    updatedAt: now,
  }));
}

function cloneSheet(
  template: StoredSheet,
  id: string,
  name: string,
  order: number,
  rows: StoredRow[],
): StoredSheet {
  return {
    ...template,
    sheetId: id,
    name,
    order,
    open: true,
    rows,
    columnWidths: {},
    columnOrder: null,
  };
}

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15_000,
  });
}

async function readWorkspaceMain(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open("mamep2026", 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore("kv");
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("kv", "readonly");
          const get = tx.objectStore("kv").get("workspace");
          get.onerror = () => {
            db.close();
            reject(get.error);
          };
          get.onsuccess = () => {
            db.close();
            resolve(get.result);
          };
        };
      }),
  );
}

async function writeWorkspaceMain(
  page: Page,
  workspace: StoredWorkspace,
): Promise<void> {
  await page.evaluate(
    (nextWorkspace) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("mamep2026", 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore("kv");
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("kv", "readwrite");
          const store = tx.objectStore("kv");
          store.put(nextWorkspace, "workspace");
          store.delete("workspace-backup");
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    workspace,
  );
}

/**
 * 先用应用自身生成合法默认工作区，再按持久化形态替换为测试数据。
 * 轮询事实源而非固定 sleep，避免与 IndexedDB 初始化/自动保存竞态。
 */
async function seedWorkspace(
  page: Page,
  mutate: (workspace: StoredWorkspace) => void,
): Promise<void> {
  await openApp(page);
  await expect
    .poll(async () => (await readWorkspaceMain(page)) !== undefined, {
      timeout: 5000,
    })
    .toBe(true);
  const raw = await readWorkspaceMain(page);
  if (typeof raw !== "object" || raw === null) {
    throw new Error("default workspace was not persisted");
  }
  const workspace = structuredClone(raw) as StoredWorkspace;
  mutate(workspace);
  await writeWorkspaceMain(page, workspace);
}

/** 在应用脚本前安装首屏可交互与长任务观察器；每个 page navigation 自动重建。 */
async function installPerfObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: BrowserPerfState = {
      firstInteractiveAt: null,
      longTasks: [],
    };
    Object.defineProperty(window, "__mamepPerf", {
      value: state,
      configurable: true,
    });

    const markInteractive = (): void => {
      if (state.firstInteractiveAt !== null) return;
      const active = document.querySelector(
        ".register-table-tabs .ant-tabs-content-active",
      );
      const row = active?.querySelector<HTMLElement>("[data-row-key^='perf-']");
      const dataCell = row?.querySelector<HTMLElement>(
        '[data-register-cell="data"]',
      );
      if (
        row !== undefined &&
        row !== null &&
        dataCell !== undefined &&
        dataCell !== null &&
        row.getBoundingClientRect().height > 0
      ) {
        state.firstInteractiveAt = performance.now();
      }
    };

    const observer = new MutationObserver(markInteractive);
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    requestAnimationFrame(markInteractive);

    try {
      const longTaskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.longTasks.push({
            startTime: entry.startTime,
            duration: entry.duration,
          });
        }
      });
      longTaskObserver.observe({ type: "longtask", buffered: true });
    } catch {
      // 浏览器不支持 longtask 时仍保留首屏和交互耗时断言。
    }
  });
}

/**
 * 时间点/计时均来自页面 performance.now()，避免把 Playwright 协议往返
 * 误算进 UI 处理耗时。
 */
async function pageNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now());
}

async function getPerfState(page: Page): Promise<BrowserPerfState> {
  return page.evaluate(() => {
    const state = (window as unknown as { __mamepPerf?: BrowserPerfState })
      .__mamepPerf;
    if (state === undefined) throw new Error("performance observer missing");
    return {
      firstInteractiveAt: state.firstInteractiveAt,
      longTasks: [...state.longTasks],
    };
  });
}

async function resetLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = (window as unknown as { __mamepPerf?: BrowserPerfState })
      .__mamepPerf;
    if (state !== undefined) state.longTasks.length = 0;
  });
}

function activeWorkspace(page: Page) {
  return page.locator(".register-table-tabs .ant-tabs-content-active").first();
}

function activeRow(page: Page, key: string) {
  return activeWorkspace(page).locator(`[data-row-key="${key}"]`);
}

async function expectRowTriple(
  page: Page,
  key: string,
  name: string,
  address: string,
  data: string,
): Promise<void> {
  const row = activeRow(page, key);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await expect(row.locator('[data-register-cell="name"]')).toHaveText(name);
  await expect(row.locator('[data-register-cell="address"]')).toHaveText(
    address,
  );
  await expect(row.locator('[data-register-cell="data"]')).toHaveText(data);
  const height = await row.evaluate(
    (element) => element.getBoundingClientRect().height,
  );
  expect(Math.abs(height - DESKTOP_ROW_HEIGHT)).toBeLessThanOrEqual(1);
}

/** 在页面内滚动到目标行并等待其进入可见区域，返回 scrollTop 设置到可见耗时。 */
async function scrollToRow(page: Page, key: string, toBottom: boolean) {
  return page.evaluate(
    async ({ targetKey, bottom }) => {
      const active = document.querySelector(
        ".register-table-tabs .ant-tabs-content-active",
      );
      const holder = active?.querySelector<HTMLElement>(
        ".ant-table-tbody-virtual-holder, .ant-table-body",
      );
      if (holder === null || holder === undefined) {
        throw new Error("table scroll container missing");
      }
      const started = performance.now();
      holder.scrollTop = bottom ? holder.scrollHeight : 0;

      await new Promise<void>((resolve, reject) => {
        const deadline = started + 3000;
        const tick = (): void => {
          const row = document.querySelector<HTMLElement>(
            `.register-table-tabs .ant-tabs-content-active [data-row-key="${targetKey}"]`,
          );
          if (
            row !== null &&
            row.getBoundingClientRect().height > 0 &&
            row.getBoundingClientRect().bottom > 0
          ) {
            resolve();
            return;
          }
          if (performance.now() > deadline) {
            reject(new Error(`row ${targetKey} did not become visible`));
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return performance.now() - started;
    },
    { targetKey: key, bottom: toBottom },
  );
}

/**
 * 提交 Data：填充由 Playwright 完成，Enter→重渲染由页面内计时。
 * 同时返回提交后焦点位置，验收不得把焦点跳到其他行。
 */
async function commitDataCell(
  page: Page,
  key: string,
  value: string,
): Promise<{
  commitMs: number;
  eventDurationMs: number;
  focusedRowKey: string | null;
  focusedTag: string;
}> {
  const row = activeRow(page, key);
  const dataCell = row.locator('[data-register-cell="data"]');
  await dataCell.click();
  const input = row.locator('input[data-register-cell="data"]');
  await input.fill(value);
  // fill 的 React onChange 渲染完成后再开始计时，确保被测对象是 Enter 提交本身。
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(
    ({ expected, rowKey }) => {
      const started = performance.now();
      const root = document.querySelector(
        ".register-table-tabs .ant-tabs-content-active",
      );
      if (root === null) throw new Error("active table missing");
      const committed = (): boolean => {
        const targetRow = document.querySelector(
          `.register-table-tabs .ant-tabs-content-active [data-row-key="${rowKey}"]`,
        );
        const currentInput = targetRow?.querySelector<HTMLInputElement>(
          'input[data-register-cell="data"]',
        );
        const cell = targetRow?.querySelector<HTMLElement>(
          '[data-register-cell="data"]',
        );
        return (
          currentInput === null &&
          cell !== null &&
          cell !== undefined &&
          cell.textContent?.includes(expected) === true
        );
      };
      const commitMs = new Promise<number>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          observer.disconnect();
          reject(new Error("Data cell commit did not render"));
        }, 1000);
        const observer = new MutationObserver(() => {
          if (!committed()) return;
          observer.disconnect();
          window.clearTimeout(timeout);
          resolve(performance.now() - started);
        });
        observer.observe(root, {
          childList: true,
          subtree: true,
          characterData: true,
        });
      });
      // Event Timing 的 durationThreshold 下限为 16ms，低于它的快速提交不会上报。
      // 这里独立测量 Enter→第二帧的真实耗时，作为被抑制事件的保守上界：绝不能把
      // 1000ms 兜底延迟当成提交耗时，否则一个假样本会把 4 个样本的上中位数顶高，
      // 让单帧抖动误判为持续退化（与生产性能用例的口径一致）。
      const paintDuration = new Promise<number>((resolvePainted) => {
        let guard = 0;
        const onKeyDown = (event: KeyboardEvent): void => {
          if (
            event.key !== "Enter" ||
            !(event.target instanceof HTMLInputElement) ||
            event.target.dataset.registerCell !== "data"
          ) {
            return;
          }
          window.removeEventListener("keydown", onKeyDown, true);
          window.clearTimeout(guard);
          const eventStart = event.timeStamp;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              resolvePainted(performance.now() - eventStart);
            }),
          );
        };
        window.addEventListener("keydown", onKeyDown, true);
        guard = window.setTimeout(() => {
          window.removeEventListener("keydown", onKeyDown, true);
          resolvePainted(performance.now() - started);
        }, 1000);
      });
      const eventDuration = new Promise<number>((resolve) => {
        const fallback = window.setTimeout(() => {
          observer.disconnect();
          // 事件被抑制（<16ms）：以实测 Enter→paint 上界兜底。
          void paintDuration.then(resolve);
        }, 1000);
        const observer = new PerformanceObserver((list) => {
          const event = list
            .getEntries()
            .find(
              (entry) =>
                entry.entryType === "event" &&
                entry.name === "keydown" &&
                entry.startTime >= started,
            );
          if (event === undefined) return;
          observer.disconnect();
          window.clearTimeout(fallback);
          // 取 Event Timing 与实测 Enter→paint 的较大值，保持保守。
          void paintDuration.then((paintMs) =>
            resolve(Math.max(event.duration, paintMs)),
          );
        });
        observer.observe({
          type: "event",
          durationThreshold: 16,
        } as PerformanceObserverInit & { durationThreshold: number });
      });
      (
        window as unknown as {
          __mamepCommitProbe?: {
            commitMs: Promise<number>;
            eventDuration: Promise<number>;
          };
        }
      ).__mamepCommitProbe = { commitMs, eventDuration };
    },
    { expected: value, rowKey: key },
  );
  try {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
  } finally {
    await cdp.detach();
  }
  return page.evaluate(async () => {
    const probe = (
      window as unknown as {
        __mamepCommitProbe?: {
          commitMs: Promise<number>;
          eventDuration: Promise<number>;
        };
      }
    ).__mamepCommitProbe;
    if (probe === undefined) throw new Error("commit probe missing");
    const [commitMs, eventDurationMs] = await Promise.all([
      probe.commitMs,
      probe.eventDuration,
    ]);
    // 焦点恢复是提交后的 passive effect；单等一帧再读取，但不把一个额外帧算入提交耗时。
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    const focused = document.activeElement;
    return {
      commitMs,
      eventDurationMs,
      focusedRowKey:
        focused instanceof Element
          ? (focused.closest("[data-row-key]")?.getAttribute("data-row-key") ??
            null)
          : null,
      focusedTag: focused?.tagName ?? "NONE",
    };
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const current = sorted[middle];
  if (current === undefined) throw new Error("median requires one value");
  if (sorted.length % 2 === 1) return current;
  const previous = sorted[middle - 1];
  if (previous === undefined) throw new Error("median value missing");
  return (previous + current) / 2;
}

async function collectRuntimeMetrics(
  page: Page,
  sampleCount = 1,
): Promise<{
  heapBytes: number;
  nodes: number;
}> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Performance.enable");
    let best: { heapBytes: number; nodes: number } | null = null;
    for (let sample = 0; sample < sampleCount; sample += 1) {
      // 虚拟表切页后仍有 useAfterFirstPaint 延迟挂载的单元格控件。每个样本都等待
      // 两帧让 React 提交，再 GC；多次取最小值可过滤单帧节点池扩张，同时保留对
      // 稳态持续增长的检测能力。
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await cdp.send("HeapProfiler.collectGarbage");
      const response = (await cdp.send("Performance.getMetrics")) as {
        metrics: CdpPerformanceMetric[];
      };
      const value = (name: string): number =>
        response.metrics.find((metric) => metric.name === name)?.value ?? 0;
      const current = {
        heapBytes: value("JSHeapUsedSize"),
        nodes: value("Nodes"),
      };
      if (best === null || current.nodes < best.nodes) best = current;
    }
    if (best === null) throw new Error("no runtime metrics collected");
    return best;
  } finally {
    await cdp.detach();
  }
}

async function attachMetrics(
  page: Page,
  testInfo: TestInfo,
  name: string,
  metrics: Record<string, unknown>,
): Promise<void> {
  const payload = {
    generatedAt: new Date().toISOString(),
    environment: {
      browser: testInfo.project.name,
      viewport: page.viewportSize(),
      baseUrl: BASE_URL,
      rowCount: ROW_COUNT,
      transport: "mock",
    },
    ...metrics,
  };
  console.log(`[${name}] ${JSON.stringify(payload)}`);
  await testInfo.attach(`${name}.json`, {
    body: JSON.stringify(payload, null, 2),
    contentType: "application/json",
  });
}

test("1000 行普通表：虚拟滚动下编辑、选择、新增、切页与自动保存保持数据一致", async ({
  page,
}, testInfo) => {
  await seedWorkspace(page, (workspace) => {
    const template = mainSheet(workspace);
    const main = cloneSheet(
      template,
      "perf-main-sheet",
      "Perf Main",
      0,
      buildRows("main", ROW_COUNT),
    );
    const small = cloneSheet(
      template,
      "perf-small-sheet",
      "Perf Small",
      1,
      buildRows("small", 3),
    );
    workspace.sheets = [main, small];
    workspace.activeSheetId = main.sheetId;
  });

  await installPerfObserver(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15_000,
  });
  await expect(activeRow(page, rowId("main", 0))).toBeVisible();
  // 首屏探针要求首行真实数据格已从延迟占位升级（与范围/位用例口径一致）；
  // 占位升级延迟按行 key 哈希散列，须等其挂载后再读取探针。
  await expect(
    activeRow(page, rowId("main", 0)).locator('[data-register-cell="data"]'),
  ).toBeVisible({ timeout: 15_000 });
  const perfAfterLoad = await getPerfState(page);
  expect(perfAfterLoad.firstInteractiveAt).not.toBeNull();
  expect(perfAfterLoad.firstInteractiveAt ?? Infinity).toBeLessThanOrEqual(
    FIRST_INTERACTIVE_BUDGET_MS,
  );

  // 普通 1000 行表必须启用虚拟滚动：仅保留有界 DOM 行，行高固定为 45px。
  await expect(
    activeWorkspace(page).locator(".ant-table-tbody-virtual-holder"),
  ).toHaveCount(1);
  await expectRowTriple(
    page,
    rowId("main", 0),
    rowName("main", 0),
    "0",
    rowData(0),
  );
  const renderedRowsAtTop = await activeWorkspace(page)
    .locator("[data-row-key]")
    .count();
  expect(renderedRowsAtTop).toBeGreaterThan(0);
  expect(renderedRowsAtTop).toBeLessThan(100);

  await resetLongTasks(page);
  const scrollToBottomMs = await scrollToRow(page, rowId("main", 999), true);
  // 开发模式严格双渲染与 Vite 的绝对耗时只记录；生产目标由独立生产用例强制断言。
  // 此处仍统计滚动窗口长任务，作为开发环境回归信号。
  await page.waitForTimeout(480);
  const scrollPerformance = await getPerfState(page);
  const scrollLongTaskMaxMs = Math.max(
    0,
    ...scrollPerformance.longTasks.map((entry) => entry.duration),
  );
  expect(scrollToBottomMs).toBeLessThan(500);
  expect(scrollLongTaskMaxMs).toBeLessThan(500);
  await expectRowTriple(
    page,
    rowId("main", 999),
    rowName("main", 999),
    "999",
    rowData(999),
  );

  // 末尾单元格提交：验证离屏卸载/重挂载后行数据没有错位。
  const bottomCommit = await commitDataCell(page, rowId("main", 999), "BEEF");
  expect(bottomCommit.focusedRowKey).toBe(rowId("main", 999));
  await expect(
    activeRow(page, rowId("main", 999)).locator('[data-register-cell="data"]'),
  ).toHaveText("BEEF");
  const bottomCommitRepeat1 = await commitDataCell(
    page,
    rowId("main", 999),
    "BEE1",
  );
  const bottomCommitRepeat2 = await commitDataCell(
    page,
    rowId("main", 999),
    "BEE2",
  );
  for (const result of [bottomCommitRepeat1, bottomCommitRepeat2]) {
    expect(result.focusedRowKey).toBe(rowId("main", 999));
  }

  await scrollToRow(page, rowId("main", 0), false);
  const topCommit = await commitDataCell(page, rowId("main", 0), "CAFE");
  expect(topCommit.focusedRowKey).toBe(rowId("main", 0));
  await expectRowTriple(
    page,
    rowId("main", 0),
    rowName("main", 0),
    "0",
    "CAFE",
  );
  const commitSamples = [
    bottomCommit.commitMs,
    bottomCommitRepeat1.commitMs,
    bottomCommitRepeat2.commitMs,
    topCommit.commitMs,
  ];
  const eventDurationSamples = [
    bottomCommit.eventDurationMs,
    bottomCommitRepeat1.eventDurationMs,
    bottomCommitRepeat2.eventDurationMs,
    topCommit.eventDurationMs,
  ];
  // 保留中位数作为目标验收：单帧浏览器调度抖动不等于持续响应退化。
  const commitMedianMs = median(commitSamples);
  const eventDurationMedianMs = median(eventDurationSamples);
  expect(eventDurationMedianMs).toBeLessThanOrEqual(CELL_COMMIT_BUDGET_MS);
  expect(Math.max(...commitSamples)).toBeLessThanOrEqual(250);

  // 选择：勾选首两行，确认选择状态只出现在对应行。
  const firstCheckbox = activeRow(page, rowId("main", 0)).locator(
    '.ant-table-selection-column input[type="checkbox"]',
  );
  const secondCheckbox = activeRow(page, rowId("main", 1)).locator(
    '.ant-table-selection-column input[type="checkbox"]',
  );
  await firstCheckbox.check();
  await secondCheckbox.check();
  await expect(firstCheckbox).toBeChecked();
  await expect(secondCheckbox).toBeChecked();

  // Ctrl+I 在有选区时插入到选区后；清除选区以验证表尾追加。
  await firstCheckbox.uncheck();
  await secondCheckbox.uncheck();
  const addStarted = await pageNow(page);
  await page.keyboard.press("Control+i");
  await expect(page.locator(".table-toolbar__info").last()).toContainText(
    "1001",
    {
      timeout: 5000,
    },
  );
  const addRowMs = (await pageNow(page)) - addStarted;

  // 标签页切换：小表与 1000 行表之间往返，切回后已提交数据仍在。
  await resetLongTasks(page);
  const switchToSmallStarted = await pageNow(page);
  await page.getByRole("tab", { name: "Perf Small", exact: true }).click();
  await expect(activeRow(page, rowId("small", 0))).toBeVisible();
  const switchToSmallMs = (await pageNow(page)) - switchToSmallStarted;
  const switchBackStarted = await pageNow(page);
  await page.getByRole("tab", { name: "Perf Main", exact: true }).click();
  await expect(activeRow(page, rowId("main", 0))).toBeVisible();
  await expect(
    activeRow(page, rowId("main", 0)).locator('[data-register-cell="data"]'),
  ).toHaveText("CAFE");
  const switchBackMs = (await pageNow(page)) - switchBackStarted;

  // 自动保存：轮询 IndexedDB，直到新增行数和两处单元格修改全部落盘。
  const autosaveStarted = await pageNow(page);
  await expect
    .poll(
      async () => {
        const raw = await readWorkspaceMain(page);
        if (typeof raw !== "object" || raw === null) return null;
        const workspace = raw as StoredWorkspace;
        const rows = mainSheet(workspace).rows;
        return {
          count: rows.length,
          firstData: rows[0]?.cellText ?? null,
          lastData: rows[999]?.cellText ?? null,
        };
      },
      { timeout: 10_000 },
    )
    .toEqual({ count: 1001, firstData: "CAFE", lastData: "BEE2" });
  const autosaveMs = (await pageNow(page)) - autosaveStarted;

  // 反复滚动+切页后强制 GC，检查堆和 DOM 节点没有持续累积。
  const memoryBefore = await collectRuntimeMetrics(page, 3);
  for (let cycle = 0; cycle < 6; cycle += 1) {
    await scrollToRow(page, rowId("main", 999), true);
    await scrollToRow(page, rowId("main", 0), false);
    await page.getByRole("tab", { name: "Perf Small", exact: true }).click();
    await expect(activeRow(page, rowId("small", 0))).toBeVisible();
    await page.getByRole("tab", { name: "Perf Main", exact: true }).click();
    await expect(activeRow(page, rowId("main", 0))).toBeVisible();
  }
  const memoryAfterWarmCycles = await collectRuntimeMetrics(page, 3);
  // 第二组循环用于区分虚拟列表一次性节点池扩张与持续泄漏。
  for (let cycle = 0; cycle < 6; cycle += 1) {
    await scrollToRow(page, rowId("main", 999), true);
    await scrollToRow(page, rowId("main", 0), false);
    await page.getByRole("tab", { name: "Perf Small", exact: true }).click();
    await expect(activeRow(page, rowId("small", 0))).toBeVisible();
    await page.getByRole("tab", { name: "Perf Main", exact: true }).click();
    await expect(activeRow(page, rowId("main", 0))).toBeVisible();
  }
  const memoryAfter = await collectRuntimeMetrics(page, 3);
  const renderedRowsAfterCycles = await activeWorkspace(page)
    .locator("[data-row-key]")
    .count();
  expect(renderedRowsAfterCycles).toBeLessThan(100);
  expect(memoryAfter.nodes - memoryAfterWarmCycles.nodes).toBeLessThan(2000);
  expect(memoryAfter.heapBytes - memoryBefore.heapBytes).toBeLessThan(
    16 * 1024 * 1024,
  );

  const cyclePerf = await getPerfState(page);
  const maxCycleLongTaskMs = Math.max(
    0,
    ...cyclePerf.longTasks.map((entry) => entry.duration),
  );

  await attachMetrics(page, testInfo, "register-table-1000-virtual", {
    startup: {
      firstInteractiveMs: perfAfterLoad.firstInteractiveAt,
      longTaskMaxMs: Math.max(
        0,
        ...perfAfterLoad.longTasks.map((entry) => entry.duration),
      ),
    },
    virtualScrolling: {
      renderedRowsAtTop,
      renderedRowsAfterCycles,
      rowHeightPx: DESKTOP_ROW_HEIGHT,
      scrollToBottomMs,
      scrollLongTaskMaxMs,
    },
    interactions: {
      commitMs: commitSamples,
      commitMedianMs,
      commitMaxMs: Math.max(...commitSamples),
      eventDurationMs: eventDurationSamples,
      eventDurationMedianMs,
      addRowMs,
      switchToSmallMs,
      switchBackMs,
      maxCycleLongTaskMs,
    },
    autosaveMs,
    memory: {
      before: memoryBefore,
      afterWarmCycles: memoryAfterWarmCycles,
      after: memoryAfter,
      heapDeltaBytes: memoryAfter.heapBytes - memoryBefore.heapBytes,
      nodeDelta: memoryAfter.nodes - memoryBefore.nodes,
      steadyNodeDelta: memoryAfter.nodes - memoryAfterWarmCycles.nodes,
    },
  });
});

test("1000 行含范围行：tree 数据兼容虚拟滚动后仍可滚动与展开", async ({
  page,
}, testInfo) => {
  await seedWorkspace(page, (workspace) => {
    const template = mainSheet(workspace);
    const rows = buildRows("range", ROW_COUNT);
    const first = rows[0];
    if (first === undefined) throw new Error("missing range row");
    rows[0] = {
      ...first,
      addressDraft: "0-1",
      registerCount: 2,
      cellText: "0000 0001",
      registerValues: [0, 1],
      registers: [
        { name: "Range Hi", comment: "", dataType: "hex" },
        { name: "Range Lo", comment: "", dataType: "hex" },
      ],
    };
    const main = cloneSheet(
      template,
      "perf-range-sheet",
      "Perf Range",
      0,
      rows,
    );
    workspace.sheets = [main];
    workspace.activeSheetId = main.sheetId;
  });

  await installPerfObserver(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15_000,
  });
  await expect(activeRow(page, rowId("range", 0))).toBeVisible({
    timeout: 15_000,
  });
  // 首行数据格可能仍是占位 span（DeferredCellPlaceholder，按 key 哈希延迟约 0–382ms 升级）；
  // 等待真实单元格挂载，与首屏探针的判定口径一致。
  await expect(
    activeRow(page, rowId("range", 0)).locator('[data-register-cell="data"]'),
  ).toBeVisible({ timeout: 15_000 });
  const startup = await getPerfState(page);
  expect(startup.firstInteractiveAt).not.toBeNull();
  expect(startup.firstInteractiveAt ?? Infinity).toBeLessThanOrEqual(
    FIRST_INTERACTIVE_BUDGET_MS,
  );

  // antd v6 先扁平化 tree children 再走 Virtual BodyGrid；DOM 行数保持有界。
  await expect(
    activeWorkspace(page).locator(".ant-table-tbody-virtual-holder"),
  ).toHaveCount(1);
  expect(
    await activeWorkspace(page).locator("[data-row-key]").count(),
  ).toBeLessThan(100);
  await expectRowTriple(
    page,
    rowId("range", 0),
    rowName("range", 0),
    "0-1",
    "0000 0001",
  );

  await resetLongTasks(page);
  const expandStarted = await pageNow(page);
  await activeRow(page, rowId("range", 0))
    .getByRole("button", { name: "Expand row" })
    .click();
  await expect(
    activeWorkspace(page).locator("[data-row-key*=':c']"),
  ).toHaveCount(2);
  const expandMs = (await pageNow(page)) - expandStarted;
  expect(expandMs).toBeLessThanOrEqual(TREE_EXPAND_BUDGET_MS);
  const interactionPerf = await getPerfState(page);
  const maxLongTaskMs = Math.max(
    0,
    ...interactionPerf.longTasks.map((entry) => entry.duration),
  );
  expect(maxLongTaskMs).toBeLessThanOrEqual(
    TREE_INTERACTION_LONG_TASK_BUDGET_MS,
  );

  const scrollStarted = await pageNow(page);
  await scrollToRow(page, rowId("range", 999), true);
  const scrollToBottomMs = (await pageNow(page)) - scrollStarted;
  await expectRowTriple(
    page,
    rowId("range", 999),
    rowName("range", 999),
    "999",
    rowData(999),
  );

  await attachMetrics(page, testInfo, "register-table-1000-range", {
    startup: {
      firstInteractiveMs: startup.firstInteractiveAt,
      longTaskMaxMs: Math.max(
        0,
        ...startup.longTasks.map((entry) => entry.duration),
      ),
    },
    treeVirtualMode: {
      renderedParentRows: ROW_COUNT,
      virtualizedDomRows: await activeWorkspace(page)
        .locator("[data-row-key]")
        .count(),
      expandedChildRows: 2,
      expandMs,
      maxLongTaskMs,
      scrollToBottomMs,
    },
  });
});

test("1000 行含位明细：tree 数据兼容虚拟滚动后展开位行仍可操作", async ({
  page,
}, testInfo) => {
  // 同帧验收全部 16 个位明细；45px 行高需要更高的真实视口。
  await page.setViewportSize({ width: 1600, height: 1280 });
  await seedWorkspace(page, (workspace) => {
    const template = mainSheet(workspace);
    const rows = buildRows("bit", ROW_COUNT);
    const first = rows[0];
    if (first === undefined) throw new Error("missing bit row");
    rows[0] = {
      ...first,
      dataType: "binary",
      cellText: "0000 0000 0001",
      registerValues: [1],
    };
    const main = cloneSheet(template, "perf-bit-sheet", "Perf Bit", 0, rows);
    workspace.sheets = [main];
    workspace.activeSheetId = main.sheetId;
  });

  await installPerfObserver(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15_000,
  });
  await expect(activeRow(page, rowId("bit", 0))).toBeVisible({
    timeout: 15_000,
  });
  // 同范围行用例：等待首行数据格从占位升级为真实单元格后再读取首屏探针。
  await expect(
    activeRow(page, rowId("bit", 0)).locator('[data-register-cell="data"]'),
  ).toBeVisible({ timeout: 15_000 });
  const startup = await getPerfState(page);
  expect(startup.firstInteractiveAt).not.toBeNull();
  expect(startup.firstInteractiveAt ?? Infinity).toBeLessThanOrEqual(
    FIRST_INTERACTIVE_BUDGET_MS,
  );

  // Binary 父行同样由 Virtual BodyGrid 扁平化渲染，DOM 行数保持有界。
  await expect(
    activeWorkspace(page).locator(".ant-table-tbody-virtual-holder"),
  ).toHaveCount(1);
  expect(
    await activeWorkspace(page).locator("[data-row-key]").count(),
  ).toBeLessThan(100);
  await expectRowTriple(
    page,
    rowId("bit", 0),
    rowName("bit", 0),
    "0",
    "0000 0000 0001",
  );

  await resetLongTasks(page);
  const expandStarted = await pageNow(page);
  await activeRow(page, rowId("bit", 0))
    .getByRole("button", { name: "Expand row" })
    .click();
  await expect(
    activeWorkspace(page).locator("[data-row-key*=':b']"),
  ).toHaveCount(16);
  const expandMs = (await pageNow(page)) - expandStarted;
  expect(expandMs).toBeLessThanOrEqual(TREE_EXPAND_BUDGET_MS);
  const interactionPerf = await getPerfState(page);
  const maxLongTaskMs = Math.max(
    0,
    ...interactionPerf.longTasks.map((entry) => entry.duration),
  );
  expect(maxLongTaskMs).toBeLessThanOrEqual(
    TREE_INTERACTION_LONG_TASK_BUDGET_MS,
  );

  const scrollStarted = await pageNow(page);
  await scrollToRow(page, rowId("bit", 999), true);
  const scrollToBottomMs = (await pageNow(page)) - scrollStarted;
  await expectRowTriple(
    page,
    rowId("bit", 999),
    rowName("bit", 999),
    "999",
    rowData(999),
  );

  await attachMetrics(page, testInfo, "register-table-1000-bit", {
    startup: {
      firstInteractiveMs: startup.firstInteractiveAt,
      longTaskMaxMs: Math.max(
        0,
        ...startup.longTasks.map((entry) => entry.duration),
      ),
    },
    treeVirtualMode: {
      renderedParentRows: ROW_COUNT,
      virtualizedDomRows: await activeWorkspace(page)
        .locator("[data-row-key]")
        .count(),
      expandedBitRows: 16,
      expandMs,
      maxLongTaskMs,
      scrollToBottomMs,
    },
  });
});

for (const kind of ["normal", "range", "bit"] as const) {
  test(`fixed-width columns, resize and virtual scrolling preserve ${kind} rows`, async ({
    page,
  }, info) => {
    if (kind === "bit") await page.setViewportSize({ width: 1600, height: 1280 });
    const prefix = `combined-${kind}`;
    await seedWorkspace(page, (workspace) => {
      const rows = buildRows(prefix, ROW_COUNT);
      const first = rows[0];
      if (first === undefined) throw new Error("Missing first row");
      if (kind === "range") {
        Object.assign(first, {
          addressDraft: "0-1",
          registerCount: 2,
          cellText: "0000 0001",
          registerValues: [0, 1],
          registers: [
            { name: "Range Hi", comment: "", dataType: "hex" },
            { name: "Range Lo", comment: "", dataType: "hex" },
          ],
        });
      } else if (kind === "bit") {
        Object.assign(first, {
          dataType: "binary",
          cellText: "0000 0000 0001",
          registerValues: [1],
        });
      }
      const sheet = cloneSheet(
        mainSheet(workspace),
        prefix,
        `Combined ${kind}`,
        0,
        rows,
      );
      workspace.sheets = [sheet];
      workspace.activeSheetId = sheet.sheetId;
    });
    await page.reload();
    const first = activeRow(page, rowId(prefix, 0));
    await expect(first).toBeVisible();
    const children = activeWorkspace(page).locator(
      kind === "range" ? "[data-row-key*=':c']" : "[data-row-key*=':b']",
    );
    if (kind !== "normal") {
      await first.getByRole("button", { name: "Expand row" }).click();
      await expect(children).toHaveCount(kind === "range" ? 2 : 16);
    }
    const resizedWidth = await resizeWithFixedColumns(page);
    await scrollToRow(page, rowId(prefix, 999), true);
    await expectRowTriple(
      page,
      rowId(prefix, 999),
      rowName(prefix, 999),
      "999",
      rowData(999),
    );
    expect(
      await activeWorkspace(page).locator("[data-row-key]").count(),
    ).toBeLessThan(100);
    await scrollToRow(page, rowId(prefix, 0), false);
    await expectRowTriple(
      page,
      rowId(prefix, 0),
      rowName(prefix, 0),
      kind === "range" ? "0-1" : "0",
      kind === "range"
        ? "0000 0001"
        : kind === "bit"
          ? "0000 0000 0001"
          : "0000",
    );
    if (kind !== "normal")
      await expect(children).toHaveCount(kind === "range" ? 2 : 16);
    const nameHeader = activeWorkspace(page)
      .locator("th")
      .filter({ hasText: /^Name$/ })
      .first();
    expect(
      Math.abs(
        (await nameHeader.evaluate(
          (element) => element.getBoundingClientRect().width,
        )) - resizedWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const data = first.locator('[data-register-cell="name"]');
    await data.click();
    await data.fill(`Edited ${kind}`);
    await data.press("Enter");
    await expect(data).toHaveAttribute(
      "data-committed-value",
      `Edited ${kind}`,
    );
    await info.attach(`combined-${kind}`, {
      body: JSON.stringify({
        kind,
        parentRows: ROW_COUNT,
        resizedWidth,
        renderedRows: await activeWorkspace(page)
          .locator("[data-row-key]")
          .count(),
      }),
      contentType: "application/json",
    });
  });
}

test("auto-fit includes offscreen rows and follows the current search", async ({page}) => {
  const wideComment = "离屏备注 Long comment ".repeat(20);
  await seedWorkspace(page, (workspace) => {
    const sheet = mainSheet(workspace);
    sheet.rows = buildRows("fit", ROW_COUNT);
    const last = sheet.rows.at(-1);
    if (!last) throw new Error("Missing last row");
    last.comment = wideComment;
  });
  await page.reload();
  const table = activeWorkspace(page);
  await expect(table.locator(".ant-table-tbody-virtual-holder")).toBeVisible();
  await expect(table.getByText(wideComment, {exact: true})).toHaveCount(0);
  const fit = async () => {
    await table.getByRole("button", {name: "Table", exact: true}).focus();
    await page.keyboard.press("Control+Alt+r");
  };
  const header = table.locator('th[data-column-key="comment"]');
  const width = () => header.evaluate((el) => el.getBoundingClientRect().width);
  await fit();
  await expect.poll(width).toBeGreaterThan(1000);
  const longWidth = await width();
  const search = table.getByPlaceholder("Search name or address");
  await search.fill(rowName("fit", 0));
  await fit();
  await expect.poll(width).toBeLessThan(longWidth);
  await search.fill("no matching row");
  await fit();
  await expect(header).toBeVisible();
  expect(await width()).toBeLessThan(longWidth);
  const viewport = table.locator(".ant-table-header");
  const rightEdge = (el: Element) => Math.round(el.getBoundingClientRect().right);
  const fittedRightGap = async () => Math.abs(
    await viewport.evaluate(rightEdge) - await header.evaluate(rightEdge),
  );
  await expect.poll(fittedRightGap).toBeLessThanOrEqual(2);
  const nameColumn = table.locator('th[data-column-key="name"]');
  const initialNameWidth = await nameColumn.evaluate((el) => el.clientWidth);
  const initialCommentWidth = await width();
  const size = page.viewportSize();
  if (!size) throw new Error("Missing viewport size");
  await page.setViewportSize({ ...size, width: size.width + 300 });
  await expect.poll(width).toBeGreaterThan(initialCommentWidth);
  await expect.poll(fittedRightGap).toBeLessThanOrEqual(2);
  expect(await nameColumn.evaluate((el) => el.clientWidth)).toBe(initialNameWidth);
});
