import { expect, test, type Page } from "./helpers/test";
import { waitForAutosave } from "./helpers/autosave";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

/** 默认业务列顺序（selection 列是 antd 内置第一列、无文本，不参与）。 */
const DEFAULT_ORDER = [
  "No",
  "Name",
  "Address[DEC]",
  "Poll",
  "Read",
  "Data",
  "Write",
  "Type",
  "Comment",
];

/** 语义同 dnd-kit arrayMove：移除 from 处元素并插入到 to 处（其余元素相应移位）。 */
function arrayMove<T>(items: readonly T[], from: number, to: number): T[] {
  const copy = [...items];
  const [moved] = copy.splice(from, 1);
  if (moved === undefined) return copy;
  copy.splice(to, 0, moved);
  return copy;
}

/** 表头文本 → 列 key（供 body 行同步断言映射）。 */
const HEADER_TO_KEY: Record<string, string> = {
  No: "no",
  Name: "name",
  "Address[DEC]": "address",
  Poll: "wp",
  Read: "read",
  Data: "data",
  Write: "write",
  Type: "type",
  Comment: "comment",
};

/** 连续拖拽序列（用于守住多次拖拽后的列序一致性）。 */
const DRAG_SEQUENCE: ReadonlyArray<readonly [string, string]> = [
  ["Name", "No"],
  ["Comment", "Data"],
  ["Type", "Write"],
  ["Address[DEC]", "Name"],
  ["Data", "Poll"],
  ["Write", "Read"],
  ["Comment", "No"],
  ["Type", "Name"],
  ["Read", "Data"],
  ["Poll", "Type"],
  ["Name", "Comment"],
  ["Data", "No"],
  ["Write", "Address[DEC]"],
  ["Comment", "Name"],
  ["Type", "Read"],
];

async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
  return errors;
}

function tableHeader(page: Page) {
  return page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-thead",
  );
}

/** 按表头文本定位列 th（限定在活动表格页签内，避免误匹配 BottomPanel 页签）。 */
function headerCell(page: Page, label: string) {
  return tableHeader(page).locator("th").filter({ hasText: label }).first();
}

/** 读取当前业务列顺序（过滤 selection 列等无文本 th）。 */
async function columnHeaders(page: Page): Promise<string[]> {
  return tableHeader(page)
    .locator("th")
    .evaluateAll((ths) =>
      ths
        .map((th) => (th.textContent ?? "").trim())
        .filter((text) => text !== ""),
    );
}

/** 读取 body 第一行各 td 的稳定列 key；selection 列无 key，drag 列固定为 drag。 */
async function firstRowColumnKeys(page: Page): Promise<string[]> {
  return page
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .first()
    .locator(".ant-table-cell")
    .evaluateAll((tds) =>
      tds.map((td) => td.getAttribute("data-column-key") ?? ""),
    );
}

/** 把 from 列表头拖到 to 列表头中心（dnd-kit PointerSensor distance:1）。 */
async function dragColumnTo(
  page: Page,
  fromLabel: string,
  toLabel: string,
): Promise<void> {
  const from = headerCell(page, fromLabel);
  const to = headerCell(page, toLabel);
  const fromBox = (await from.boundingBox()) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };
  const toBox = (await to.boundingBox()) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };
  const startX = fromBox.x + fromBox.width / 2;
  const startY = fromBox.y + fromBox.height / 2;
  const endX = toBox.x + toBox.width / 2;
  const endY = toBox.y + toBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 10 });
  await page.mouse.up();
}

test("legacy Scale layout is ignored during restore and column dragging", async ({
  page,
}) => {
  await openApp(page);
  // Persist one user edit before replacing this test browser's saved layout.
  // 限定在活动表格第 1 行，并等待其 aria-label 确认是 row 1：表格挂载期间
  // 页面级 .first() 可能先命中第 2 行，导致点击并编辑了错误的行。
  const name = page
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .first()
    .locator('[data-register-cell="name"]');
  await expect(name).toHaveAttribute("aria-label", /^Name, row 1, /);
  await name.click();
  const nameEditor = page.locator('input[data-register-cell="name"]');
  await nameEditor.fill("Legacy layout");
  await nameEditor.press("Enter");
  await waitForAutosave(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("mamep2026", 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("kv", "readwrite");
          const store = transaction.objectStore("kv");
          const read = store.get("workspace");
          read.onsuccess = () => {
            const workspace = read.result as {
              activeSheetId: string;
              sheets: {
                sheetId: string;
                columnOrder: string[];
                columnWidths: Record<string, number>;
              }[];
            };
            const sheet = workspace.sheets.find(
              (value) => value.sheetId === workspace.activeSheetId,
            );
            if (!sheet) {
              transaction.abort();
              return;
            }
            sheet.columnOrder = [
              "no",
              "name",
              "address",
              "wp",
              "read",
              "data",
              "write",
              "scale",
              "type",
              "comment",
              "drag",
            ];
            sheet.columnWidths = { type: 72, scale: 240 };
            store.put(workspace, "workspace");
          };
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onabort = transaction.onerror = () => {
            db.close();
            reject(
              transaction.error ?? new Error("Legacy layout write failed"),
            );
          };
        };
      }),
  );
  await page.reload();
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
  await expect.poll(() => columnHeaders(page)).toEqual(DEFAULT_ORDER);
  expect(
    await headerCell(page, "Type").evaluate(
      (cell) => cell.getBoundingClientRect().width,
    ),
  ).toBeCloseTo(160, 0);
  await dragColumnTo(page, "Type", "Write");
  const expected = arrayMove(
    DEFAULT_ORDER,
    DEFAULT_ORDER.indexOf("Type"),
    DEFAULT_ORDER.indexOf("Write"),
  );
  await expect.poll(() => columnHeaders(page)).toEqual(expected);
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => columnHeaders(page)).toEqual(expected);
});

test("dragging a column header reorders the columns", async ({ page }) => {
  const errors = await openApp(page);
  expect(await columnHeaders(page)).toEqual(DEFAULT_ORDER);
  // 把 Name 拖到 No 上：Name 移到 No 的位置（selection 列之后第一列）。
  await dragColumnTo(page, "Name", "No");
  await expect
    .poll(async () => columnHeaders(page), { timeout: 3000 })
    .toEqual([
      "Name",
      "No",
      "Address[DEC]",
      "Poll",
      "Read",
      "Data",
      "Write",
      "Type",
      "Comment",
    ]);
  // body 数据列必须同步跟随表头（不允许表头/数据错位）。
  const keys = await firstRowColumnKeys(page);
  expect(keys.indexOf("name")).toBe(1);
  expect(keys.indexOf("no")).toBe(2);
  expect(keys.indexOf("address")).toBe(3);
  // 拖拽不产生 console 错误。
  expect(errors).toEqual([]);
});

test("the selection checkbox column cannot be dragged", async ({ page }) => {
  const errors = await openApp(page);
  // 尝试把第一列（selection 列）拖到 Name 上：列顺序应保持不变。
  const selectionCell = tableHeader(page).locator("th").first();
  const selectionBox = (await selectionCell.boundingBox()) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };
  const nameBox = (await headerCell(page, "Name").boundingBox()) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };
  await page.mouse.move(
    selectionBox.x + selectionBox.width / 2,
    selectionBox.y + selectionBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    nameBox.x + nameBox.width / 2,
    nameBox.y + nameBox.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();
  expect(await columnHeaders(page)).toEqual(DEFAULT_ORDER);
  expect(errors).toEqual([]);
});

test("column order persists across a page reload", async ({ page }) => {
  await openApp(page);
  await dragColumnTo(page, "Name", "No");
  await expect
    .poll(async () => columnHeaders(page), { timeout: 3000 })
    .toEqual([
      "Name",
      "No",
      "Address[DEC]",
      "Poll",
      "Read",
      "Data",
      "Write",
      "Type",
      "Comment",
    ]);
  // 等待操作之后的自动保存落盘，避免刷新竞态。
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
  // 刷新后列顺序恢复（workspace 恢复），不回默认顺序。
  expect(await columnHeaders(page)).toEqual([
    "Name",
    "No",
    "Address[DEC]",
    "Poll",
    "Read",
    "Data",
    "Write",
    "Type",
    "Comment",
  ]);
});

test("column order is independent per tab (不共享)", async ({ page }) => {
  await openApp(page);
  // 表 1：把 Name 拖到最前。
  await dragColumnTo(page, "Name", "No");
  await expect
    .poll(async () => columnHeaders(page), { timeout: 3000 })
    .toEqual([
      "Name",
      "No",
      "Address[DEC]",
      "Poll",
      "Read",
      "Data",
      "Write",
      "Type",
      "Comment",
    ]);
  // 新建表 2（侧边栏添加入口，自动激活）。
  await page
    .getByRole("button", { name: "New Table", exact: true })
    .first()
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page.locator(".register-table-tabs .ant-tabs-content-active"),
  ).toContainText("Name");
  // 表 2 为默认顺序（与表 1 不共享）。
  expect(await columnHeaders(page)).toEqual(DEFAULT_ORDER);
  // 切回 HOLDING REGISTERS Sheet 1：仍保持拖拽后的顺序。
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" }).click();
  await expect(
    page.locator(".register-table-tabs .ant-tabs-content-active"),
  ).toContainText("Name");
  expect(await columnHeaders(page)).toEqual([
    "Name",
    "No",
    "Address[DEC]",
    "Poll",
    "Read",
    "Data",
    "Write",
    "Type",
    "Comment",
  ]);
});

test("repeated column drags (15×) keep the exact order and sync body rows", async ({
  page,
}) => {
  const errors = await openApp(page);
  let expected = [...DEFAULT_ORDER];
  for (const [from, to] of DRAG_SEQUENCE) {
    await dragColumnTo(page, from, to);
    // 每次拖拽后按 arrayMove 语义推进预期顺序（与领域层 moveRowToIndex 同款语义）。
    const fromIndex = expected.indexOf(from);
    const toIndex = expected.indexOf(to);
    if (fromIndex >= 0 && toIndex >= 0) {
      expected = arrayMove(expected, fromIndex, toIndex);
    }
    // 表头列序必须精确等于预期：被拖列落对位、未拖列位置不变（多次拖拽不得累积漂移）。
    expect(await columnHeaders(page)).toEqual(expected);
  }
  // 最终 body 数据行列顺序与表头同步（不允许表头/数据错位）。
  // 注意：body 首行首列为 rowSelection 复选框（antd 生成 aria-label="Select row 1"），
  // 最右为 drag 列手柄（label="Drag to reorder"），本序列未拖它、恒在末尾。
  const bodyKeys = await firstRowColumnKeys(page);
  expect(bodyKeys).toEqual([
    "",
    ...expected.map((header) => HEADER_TO_KEY[header] ?? ""),
    "drag",
  ]);
  // 拖拽全程无 console 错误。
  expect(errors).toEqual([]);
});
