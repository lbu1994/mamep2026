import { openCommandMenu, addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";
import { layoutBox, waitForTableLayout } from "../helpers/layout";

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

async function fitButton(page: Page) {
  return (await openCommandMenu(page, "Table")).getByRole("menuitem", { name: /Auto-fit Columns/ });
}

async function columnHeaders(page: Page): Promise<string[]> {
  return tableHeader(page)
    .locator("th")
    .evaluateAll((ths) =>
      ths
        .map((th) => (th.textContent ?? "").trim())
        .filter((text) => text !== ""),
    );
}

async function columnWidth(page: Page, label: string): Promise<number> {
  let width = 0;
  await expect
    .poll(
      async () => {
        width = await headerCell(page, label).evaluate(
          (el) => (el as HTMLElement).offsetWidth,
        );
        return width;
      },
      { timeout: 3000 },
    )
    .toBeGreaterThan(0);
  return width;
}

/** 把 from 列表头拖到 to 列表头中心（dnd-kit PointerSensor distance:1）。 */
async function dragColumnTo(
  page: Page,
  fromLabel: string,
  toLabel: string,
): Promise<void> {
  await waitForTableLayout(page);
  const from = headerCell(page, fromLabel);
  const to = headerCell(page, toLabel);
  const fromBox = await layoutBox(from);
  const toBox = await layoutBox(to);
  const startX = fromBox.x + fromBox.width / 2;
  const startY = fromBox.y + fromBox.height / 2;
  const endX = toBox.x + toBox.width / 2;
  const endY = toBox.y + toBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 10 });
  await page.mouse.up();
}

/** 拖动某列表头右侧 react-resizable 手柄 deltaX 像素（向右为正）。 */
async function dragHeaderHandle(
  page: Page,
  label: string,
  deltaX: number,
): Promise<void> {
  await waitForTableLayout(page);
  const handle = headerCell(page, label).locator(".react-resizable-handle");
  await expect(handle).toHaveCount(1);
  const box = await layoutBox(handle);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, startY, { steps: 8 });
  await page.mouse.up();
}

/** 读取 body 第一行各 td 的稳定列 key；首列抓手无 key。 */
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

const CUSTOM_ORDER = ["Name", "No", ...DEFAULT_ORDER.slice(2)];

test("auto-fit is available on a new sheet and preserves its customized order", async ({
  page,
}) => {
  const errors = await openApp(page);
  await expect(await fitButton(page)).toBeEnabled();
  await page.keyboard.press("Escape");
  await dragColumnTo(page, "Name", "No");
  await dragHeaderHandle(page, "Name", 60);
  const before = await columnWidth(page, "Name");
  await (await fitButton(page)).click();
  expect(await columnHeaders(page)).toEqual(CUSTOM_ORDER);
  expect(await columnWidth(page, "Name")).toBeLessThan(before);
  expect(await firstRowColumnKeys(page)).toEqual([
    "",
    ...CUSTOM_ORDER.map((header) => HEADER_TO_KEY[header]),
  ]);
  expect(errors).toEqual([]);
});

test("fitted widths and order persist across reload", async ({ page }) => {
  await openApp(page);
  await dragColumnTo(page, "Name", "No");
  await (await fitButton(page)).click();
  const width = await columnWidth(page, "Name");
  await waitForAutosave(page);
  await page.reload();
  // 刷新后重新 hydration；全量并发下表格恢复可能超过默认 5s。
  await expect(
    page.locator('[data-startup-hydrated="true"]'),
  ).toBeVisible({ timeout: 30000 });
  await expect(headerCell(page, "Comment")).toBeVisible({ timeout: 30000 });
  expect(await columnHeaders(page)).toEqual(CUSTOM_ORDER);
  expect(await columnWidth(page, "Name")).toEqual(width);
});

test("fitting one sheet leaves the other sheet's widths and order intact", async ({
  page,
}) => {
  await openApp(page);
  await addHoldingTable(page);
  await dragColumnTo(page, "Data", "Write");
  await dragHeaderHandle(page, "Type", 40);
  const secondOrder = await columnHeaders(page);
  const secondWidth = await columnWidth(page, "Type");
  expect(secondOrder.indexOf("Data")).toBeGreaterThan(
    secondOrder.indexOf("Write"),
  );
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" }).click();
  await (await fitButton(page)).click();
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 2" }).click();
  expect(await columnHeaders(page)).toEqual(secondOrder);
  expect(await columnWidth(page, "Type")).toBe(secondWidth);
});

test("close left counts open tabs, supports cancellation and keeps sheets in the sidebar", async ({
  page,
}) => {
  await openApp(page);
  const first = page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" });
  const openLeftCount = await page
    .locator(".register-table-tabs > .ant-tabs-nav [role=tab]")
    .count();
  await addHoldingTable(page);
  const second = page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 2" });
  async function closeLeft() {
    await second.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Close to the Left/ }).click();
  }
  await closeLeft();
  const dialog = page.getByRole("dialog", { name: "Close Tables to the Left" });
  await expect(dialog).toContainText(`${openLeftCount} table(s)`);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(first).toBeVisible();
  await closeLeft();
  await dialog.getByRole("button", { name: "Close Tabs" }).click();
  await expect(first).toHaveCount(0);
  await expect(second).toHaveAttribute("aria-selected", "true");
  await second.click({ button: "right" });
  await expect(
    page.getByRole("menuitem", { name: /Close to the Left/ }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await page
    .locator(".sheet-sidebar .sheet-item")
    .filter({ hasText: /Sheet 1$/ })
    .first()
    .click();
  await expect(first).toBeVisible();
});
