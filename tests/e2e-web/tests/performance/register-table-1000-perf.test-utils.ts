import type { Page, TestInfo } from "@playwright/test";
import { expect } from "../fixtures";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

export const ROW_COUNT = 1000;

export const DESKTOP_ROW_HEIGHT = 45;

export const CELL_COMMIT_BUDGET_MS = 100;

// dev server + React StrictMode 的实验室噪声高于生产目标；用例记录该值，
// 并以 5s 捕获“基本不可交互”的灾难性回归。生产性能门禁由独立基线任务约束。
export const FIRST_INTERACTIVE_BUDGET_MS = 5000;

export const TREE_EXPAND_BUDGET_MS = 1000;

export const TREE_INTERACTION_LONG_TASK_BUDGET_MS = 500;

// Fixed columns in this UI have fixed widths; they are not pinned to the viewport.
export async function resizeWithFixedColumns(page: Page): Promise<number> {
  const header = activeWorkspace(page).locator(".ant-table-thead");
  const fixed = header.locator("th").filter({ hasText: /^No$/ }).first();
  const name = header
    .locator("th")
    .filter({ hasText: /^Name$/ })
    .first();
  const fixedWidth = await fixed.evaluate((element) => element.getBoundingClientRect().width);
  await expect(fixed.locator(".react-resizable-handle")).toHaveCount(0);
  const before = await name.evaluate((element) => element.getBoundingClientRect().width);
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
    .poll(() => name.evaluate((element) => element.getBoundingClientRect().width))
    .toBeGreaterThan(before + 60);
  expect(
    Math.abs(
      (await fixed.evaluate((element) => element.getBoundingClientRect().width)) - fixedWidth,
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

export interface StoredWorkspace {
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

export function mainSheet(workspace: StoredWorkspace): StoredSheet {
  const sheet = workspace.sheets[0];
  if (sheet === undefined) throw new Error("seeded workspace has no sheet");
  return sheet;
}

export function rowName(prefix: string, index: number): string {
  return `Perf ${prefix} ${String(index + 1).padStart(4, "0")}`;
}

export function rowId(prefix: string, index: number): string {
  return `perf-${prefix}-${String(index + 1).padStart(4, "0")}`;
}

export function rowData(index: number): string {
  return (index % 0x10000).toString(16).padStart(4, "0").toUpperCase();
}

/** 构造普通 1000 行；每行 Name/Address/Data 有可交叉校验的唯一组合。 */
export function buildRows(prefix: string, count: number): StoredRow[] {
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

export function cloneSheet(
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

export async function readWorkspaceMain(page: Page): Promise<unknown> {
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

async function writeWorkspaceMain(page: Page, workspace: StoredWorkspace): Promise<void> {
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
export async function seedWorkspace(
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
export async function installPerfObserver(page: Page): Promise<void> {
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
      const active = document.querySelector(".register-table-tabs .ant-tabs-content-active");
      const row = active?.querySelector<HTMLElement>("[data-row-key^='perf-']");
      const dataCell = row?.querySelector<HTMLElement>('[data-register-cell="data"]');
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
export async function pageNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now());
}

export async function getPerfState(page: Page): Promise<BrowserPerfState> {
  return page.evaluate(() => {
    const state = (window as unknown as { __mamepPerf?: BrowserPerfState }).__mamepPerf;
    if (state === undefined) throw new Error("performance observer missing");
    return {
      firstInteractiveAt: state.firstInteractiveAt,
      longTasks: [...state.longTasks],
    };
  });
}

export async function resetLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = (window as unknown as { __mamepPerf?: BrowserPerfState }).__mamepPerf;
    if (state !== undefined) state.longTasks.length = 0;
  });
}

export function activeWorkspace(page: Page) {
  return page.locator(".register-table-tabs .ant-tabs-content-active").first();
}

export function activeRow(page: Page, key: string) {
  return activeWorkspace(page).locator(`[data-row-key="${key}"]`);
}

export async function expectRowTriple(
  page: Page,
  key: string,
  name: string,
  address: string,
  data: string,
): Promise<void> {
  const row = activeRow(page, key);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await expect(row.locator('[data-register-cell="name"]')).toHaveText(name);
  await expect(row.locator('[data-register-cell="address"]')).toHaveText(address);
  await expect(row.locator('[data-register-cell="data"]')).toHaveText(data);
  const height = await row.evaluate((element) => element.getBoundingClientRect().height);
  expect(Math.abs(height - DESKTOP_ROW_HEIGHT)).toBeLessThanOrEqual(1);
}

/** 在页面内滚动到目标行并等待其进入可见区域，返回 scrollTop 设置到可见耗时。 */
export async function scrollToRow(page: Page, key: string, toBottom: boolean) {
  return page.evaluate(
    async ({ targetKey, bottom }) => {
      const active = document.querySelector(".register-table-tabs .ant-tabs-content-active");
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
export async function commitDataCell(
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
      const root = document.querySelector(".register-table-tabs .ant-tabs-content-active");
      if (root === null) throw new Error("active table missing");
      const committed = (): boolean => {
        const targetRow = document.querySelector(
          `.register-table-tabs .ant-tabs-content-active [data-row-key="${rowKey}"]`,
        );
        const currentInput = targetRow?.querySelector<HTMLInputElement>(
          'input[data-register-cell="data"]',
        );
        const cell = targetRow?.querySelector<HTMLElement>('[data-register-cell="data"]');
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
          void paintDuration.then((paintMs) => resolve(Math.max(event.duration, paintMs)));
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
    const [commitMs, eventDurationMs] = await Promise.all([probe.commitMs, probe.eventDuration]);
    // 焦点恢复是提交后的 passive effect；单等一帧再读取，但不把一个额外帧算入提交耗时。
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const focused = document.activeElement;
    return {
      commitMs,
      eventDurationMs,
      focusedRowKey:
        focused instanceof Element
          ? (focused.closest("[data-row-key]")?.getAttribute("data-row-key") ?? null)
          : null,
      focusedTag: focused?.tagName ?? "NONE",
    };
  });
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const current = sorted[middle];
  if (current === undefined) throw new Error("median requires one value");
  if (sorted.length % 2 === 1) return current;
  const previous = sorted[middle - 1];
  if (previous === undefined) throw new Error("median value missing");
  return (previous + current) / 2;
}

export async function collectRuntimeMetrics(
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

export async function attachMetrics(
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
