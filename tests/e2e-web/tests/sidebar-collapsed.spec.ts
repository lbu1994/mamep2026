import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

async function addSheet(page: Page): Promise<void> {
  await addHoldingTable(page);
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  return errors;
}

test("隐藏侧栏后仍可切换表，恢复侧栏后活动表同步", async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await openApp(page);
  await addSheet(page);
  const sidebar = page.locator(".sheet-sidebar");
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  await expect(sidebar).toContainText("HOLDING REGISTERS Sheet 2");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar).toHaveCount(0);
  const tab = page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1", exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await toggle.click();
  await expect(sidebar.locator(".ant-menu-item-selected")).toContainText("HOLDING REGISTERS Sheet 1");
  expect(errors).toEqual([]);
});

test("隐藏侧栏释放水平空间，重新展开恢复原宽且分组不溢出", async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await openApp(page);
  const sidebar = page.locator(".sheet-sidebar");
  const workspace = page.locator(".mamep-body");
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  const expanded = await sidebar.boundingBox();
  const before = await workspace.boundingBox();
  if (!expanded || !before) throw new Error("工作台未显示");
  await toggle.click();
  await expect(sidebar).toHaveCount(0);
  await expect.poll(async () => (await workspace.boundingBox())?.width).toBeGreaterThan(before.width + expanded.width - 2);
  await toggle.click();
  await expect(sidebar).toHaveCSS("width", `${expanded.width}px`);
  const groups = sidebar.locator(".sheet-sidebar__groups");
  expect(await groups.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
});
