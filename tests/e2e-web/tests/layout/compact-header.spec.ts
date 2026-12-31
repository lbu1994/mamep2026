import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test, waitForModalSettled } from "../helpers/test";

const url = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

test.beforeEach(async ({ page }) => {
  await page.goto(url);
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible();
});

test("单行顶栏与内容卡片对齐，打开多张表或收起侧栏不会增加高度", async ({ page }) => {
  const header = page.locator(".mamep-header");
  const card = page.locator(".register-table-tabs > .ant-tabs-body-holder");
  const picker = header.getByRole("button", { name: "Switch tab" });
  await expect(picker).toHaveCount(0);
  for (let i = 0; i < 5; i++) await addHoldingTable(page);
  await expect(picker).toBeVisible();
  for (const width of [1920, 1366, 1024, 900, 701, 700, 390, 370, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const active = header.getByRole("tab", { selected: true });
    await expect(active).toHaveAccessibleName("HOLDING REGISTERS 6");
    await expect(active).toBeInViewport({ ratio: 0.99 });
    await expect(active.locator(".sheet-tab__suffix")).toHaveText("6");
    await expect(active.locator(".sheet-tab__suffix")).toBeInViewport({ ratio: 0.99 });
    await expect(header.locator(".connection-cluster__state")).toHaveText("Online");
    const target = header.getByRole("button", { name: "Connection Settings" });
    await expect(target).toBeInViewport({ ratio: 0.99 });
    await expect(target.locator(".mamep-header__device")).toBeVisible({ visible: width > 700 });
    await expect(header.getByRole("button", { name: "Settings", exact: true })).toBeInViewport({ ratio: 0.99 });
    await expect.poll(() => card.evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(56);
    if (width >= 1024) {
      const bounds = await header.boundingBox();
      expect(bounds?.height).toBe(48);
      expect((await card.boundingBox())?.x).toBe(bounds?.x);
      await header.getByRole("button", { name: "Toggle sidebar" }).click();
      await expect(page.locator(".sheet-sidebar")).toHaveCount(0);
      await expect(active).toBeInViewport({ ratio: 0.99 });
      await header.getByRole("button", { name: "Toggle sidebar" }).click();
      await expect(page.locator(".sheet-sidebar")).toBeVisible();
    }
    expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test("折叠侧栏后可用键盘打开连接设置，关闭后焦点返回且连接保持", async ({ page }) => {
  const header = page.locator(".mamep-header");
  await header.getByRole("button", { name: "Toggle sidebar" }).click();
  await expect(page.locator(".sheet-sidebar")).toHaveCount(0);
  const target = header.getByRole("button", { name: "Connection Settings" });
  await target.focus();
  await expect(page.getByRole("tooltip")).toContainText("Simulated device · Modbus RTU · Online");
  await target.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Connection Settings" });
  await waitForModalSettled(dialog);
  await expect(dialog.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(target).toBeFocused();
  await expect(header.getByRole("button", { name: "Online · Disconnect" })).toBeVisible();
});

test("连接设置恢复焦点后，提示框不拦截下方表格菜单的鼠标操作", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const target = page.getByRole("button", { name: "Connection Settings", exact: true });
  await target.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Connection Settings" });
  await waitForModalSettled(dialog);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(target).toBeFocused();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toBeVisible();
  const table = page.getByRole("button", { name: "Table", exact: true });
  await table.hover({ timeout: 5000 });
  await expect(page.getByRole("menu", { name: "Table", exact: true })).toBeVisible();
});

test("极窄窗口使用深色和大字号时仍能识别活动表并操作连接", async ({ page }) => {
  await addHoldingTable(page);
  const header = page.locator(".mamep-header");
  await header.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.locator(".settings-modal");
  await waitForModalSettled(settings);
  await settings.getByText("Dark", { exact: true }).click();
  await settings.getByText("Large", { exact: true }).click();
  await settings.locator(".ant-modal-close").click();
  await expect(settings).toBeHidden();
  await page.setViewportSize({ width: 320, height: 720 });
  const target = header.getByRole("button", { name: "Connection Settings" });
  const active = header.getByRole("tab", { selected: true });
  await expect(target).toHaveCSS("width", "44px");
  await expect(active.locator(".sheet-tab__suffix")).toBeInViewport({ ratio: 0.99 });
  await expect(header.getByRole("button", { name: "Switch tab" })).toBeInViewport({ ratio: 0.99 });
  await expect(header).toHaveCSS("height", "52px");
  const status = header.locator(".connection-cluster__button");
  await status.click();
  await expect(status).toHaveAccessibleName("Offline · Connect");
  await target.click();
  const dialog = page.getByRole("dialog", { name: "Connection Settings" });
  await waitForModalSettled(dialog);
  await expect(status).toHaveAttribute("data-conn-state", "disconnected");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await status.click();
  await expect(status).toHaveAccessibleName("Online · Disconnect");
});

test("标签搜索支持键盘、无匹配、取消和窄屏关闭，关闭后表仍可重新打开", async ({ page }) => {
  await addHoldingTable(page);
  await addHoldingTable(page);
  const header = page.locator(".mamep-header");
  const picker = header.getByRole("button", { name: "Switch tab" });
  const list = page.getByRole("dialog", { name: "Switch tab" });
  const search = list.getByRole("textbox", { name: "Find open tabs" });
  await picker.click();
  await expect(search).toBeFocused();
  await search.fill("missing");
  await expect(list.getByRole("status")).toHaveText("No matching tabs");
  await search.press("Escape");
  await expect(picker).toBeFocused();
  await expect(header.getByRole("tab", { selected: true })).toHaveAccessibleName("HOLDING REGISTERS 3");
  await picker.click();
  await search.fill("registers 1");
  await search.press("ArrowDown");
  await expect(list.locator("button[aria-current]")).toBeFocused();
  await page.keyboard.press("Enter");
  const first = header.getByRole("tab", { name: "HOLDING REGISTERS 1" });
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(first).toBeFocused();
  await page.setViewportSize({ width: 390, height: 800 });
  await picker.click();
  await expect(list).toBeInViewport({ ratio: 0.99 });
  await search.fill("registers 2");
  await search.press("Enter");
  // Ant Design 为获得键盘焦点的标签加上位置播报。
  const second = header.getByRole("tab", { selected: true });
  await expect(second).toBeFocused();
  await expect(second).toHaveAccessibleName("Tab 2 of 3 HOLDING REGISTERS 2");
  await picker.click();
  await list.getByRole("button", { name: "Close HOLDING REGISTERS 2", exact: true }).click();
  await expect(list).toBeHidden();
  await expect(header.getByRole("tab", { selected: true })).toBeFocused();
  await picker.click();
  await list.getByRole("button", { name: "Close HOLDING REGISTERS 3", exact: true }).press("Enter");
  await expect(picker).toHaveCount(0);
  const remaining = header.getByRole("tab", { selected: true });
  await expect(remaining).toBeFocused();
  await expect(remaining.locator(".sheet-tab__label")).toHaveText("HOLDING REGISTERS 1");
  await page.setViewportSize({ width: 1600, height: 800 });
  const closed = page.locator(".sheet-item--closed").filter({ hasText: "HOLDING REGISTERS 2" });
  await closed.click();
  await expect(header.getByRole("tab", { selected: true })).toHaveAccessibleName("HOLDING REGISTERS 2");
});
