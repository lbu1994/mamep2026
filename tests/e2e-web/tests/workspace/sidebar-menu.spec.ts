import { addHoldingTable, groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

function sidebarItem(page: Page, name: string) {
  return page
    .locator(".ant-layout-sider li.sheet-item")
    .filter({ hasText: new RegExp(`^${name}$`) });
}

async function addSheet(page: Page): Promise<void> {
  await addHoldingTable(page);
}

test("侧栏保留表和追踪，连接设置只在顶栏显示", async ({
  page,
}) => {
  await openApp(page);

  const sider = page.locator(".ant-layout-sider");
  await expect(sider).toContainText("Register tables");
  await expect(sider).toContainText("HOLDING REGISTERS 1");
  await expect(sider.getByRole("button", { name: "Connection Settings" })).toHaveCount(0);
  await expect(page.locator(".mamep-header").getByRole("button", { name: "Connection Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("tab", { name: "About", exact: true }).click();
  await expect(settings).toContainText(/Version.*\d+\.\d+\.\d+/i);

});

test("sidebar panels and the active capsule follow the theme in the desktop and drawer layouts", async ({
  page,
}) => {
  await openApp(page);
  const sidebar = page.locator(".sheet-sidebar:visible");
  const panels = sidebar.locator(".sheet-sidebar__panel");
  const selected = sidebar.locator(".ant-menu-item-selected");
  const marker = () => selected.evaluate((item) => {
    const style = getComputedStyle(item, "::before");
    return [style.width, style.height, style.backgroundColor];
  });
  await expect(panels).toHaveCount(2);
  await expect(panels.nth(1)).toHaveAccessibleName("Trace");
  await expect(panels.nth(1).getByRole("button", { name: "New Trace" })).toBeVisible();
  await expect(panels.first()).toHaveCSS("background-color", "rgb(243, 246, 249)");
  await expect(panels.last()).toHaveCSS("border-radius", "18px");
  await expect(selected).toHaveCSS("border-radius", "999px");
  await expect(selected).toHaveCSS("height", "40px");
  await expect(selected).toHaveCSS("color", "rgb(25, 39, 55)");
  const lightMarker = await marker();
  expect(lightMarker.slice(0, 2)).toEqual(["3px", "16px"]);
  const lightFill = await selected.evaluate((item) => getComputedStyle(item).backgroundColor);
  expect(lightFill).not.toBe("rgba(0, 0, 0, 0)");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.locator(".settings-modal");
  await settings.getByText("Dark", { exact: true }).click();
  await settings.locator(".ant-modal-close").click();
  await expect(settings).toBeHidden();
  await expect(panels.first()).toHaveCSS("background-color", "rgb(28, 37, 47)");
  await expect(selected).toHaveCSS("color", "rgb(226, 234, 242)");
  const darkFill = await selected.evaluate((item) => getComputedStyle(item).backgroundColor);
  expect(darkFill).not.toBe(lightFill);
  expect(darkFill).not.toBe("rgba(0, 0, 0, 0)");
  const darkMarker = await marker();
  expect(darkMarker[2]).not.toBe(lightMarker[2]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open table list" }).click();
  await expect(panels).toHaveCount(2);
  await expect(selected).toHaveCSS("height", "44px");
  await expect(selected).toHaveCSS("background-color", darkFill);
  await expect(panels.last()).toHaveCSS("background-color", "rgb(28, 37, 47)");
  expect(await marker()).toEqual(darkMarker);
});

test("table list options menu stays inside a short window and keeps every item clickable", async ({
  page,
}) => {
  // 回归：菜单比触发点下方空间高时，角位弹层只翻转不位移，曾直接越出窗口底部，
  // 末尾条目（新建表类型）点不到。
  await page.setViewportSize({ width: 1280, height: 300 });
  await openApp(page);
  await page.getByRole("button", { name: "Table list options" }).click();

  const menu = page.locator(".ant-dropdown:not(.ant-dropdown-hidden)");
  await expect(menu).toBeVisible();
  const lastItem = menu.getByRole("menuitem", {
    name: "Input registers · R",
    exact: true,
  });
  await expect(lastItem).toBeVisible();
  const box = await lastItem.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) return;
  expect(box.y).toBeGreaterThanOrEqual(0);
  // 允许 1px 取整误差；修复前该项会落到窗口底部之外（约 345px > 300px）。
  expect(box.y + box.height).toBeLessThanOrEqual(301);

  await lastItem.click();
  // 初始活动表是 HOLDING REGISTERS，切到新建的 INPUT REGISTERS 表即证明末尾项真的生效。
  await expect(
    page.locator(".workspace-tabs .ant-tabs-tab-active"),
  ).toContainText("INPUT REGISTERS");
});

test("top bar shows connection status and opens Help through Settings", async ({ page }) => {
  await openApp(page);

  const header = page.locator(".ant-layout-header");
  // 新建入口只在侧栏 TABLES 分区，顶栏不放。
  await expect(header).not.toContainText("New Table");
  // 从站地址已迁移为每表独立设置，Header 不再显示 Slave。
  await expect(header).toContainText("Online");
  await expect(header).not.toContainText("Slave");
  await expect(header).toContainText("Simulated device");
  await expect(header.getByRole("button", { name: "Help" })).toHaveCount(0);
  await header.getByRole("button", { name: "Settings", exact: true }).click();
  const drawer = page.locator(".settings-modal:visible");
  await drawer.getByRole("tab", { name: "Help", exact: true }).click();
  await expect(drawer.getByRole("tab", { name: "About", exact: true })).toBeVisible();
  await drawer
    .locator(".ant-modal-close")
    .evaluate((el) => (el as HTMLElement).click());
});

test("register table tab bar shows the active sheet tab", async ({ page }) => {
  await openApp(page);

  await expect(
    page.locator(".workspace-tabs .ant-tabs-tab-active"),
  ).toContainText("HOLDING REGISTERS 1");
  await expect(
    page.locator(".workspace-tabs .ant-tabs-tab").first(),
  ).toContainText("HOLDING REGISTERS 1");
});

test("sidebar context menu duplicates, moves and deletes sheets", async ({
  page,
}) => {
  await openApp(page);
  await addSheet(page);
  await expect(page.locator(".ant-layout-sider")).toContainText(
    "HOLDING REGISTERS 2",
  );

  // 右键 "HOLDING REGISTERS 1"：菜单包含全部五项。
  await sidebarItem(page, "HOLDING REGISTERS 1").click({
    button: "right",
  });
  const menu = page.locator(".ant-dropdown:visible");
  await expect(menu).toContainText("Rename");
  await expect(menu).toContainText("Duplicate");
  await expect(menu).toContainText("Move Up");
  await expect(menu).toContainText("Move Down");
  await expect(menu).toContainText("Delete");
  // 首项：Move Up 禁用。
  await expect(page.getByRole("menuitem", { name: "Move Up" })).toHaveClass(
    /ant-dropdown-menu-item-disabled/,
  );
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // Duplicate：副本插入源表之后并激活，标题栏跟随。
  await sidebarItem(page, "HOLDING REGISTERS 1").click({
    button: "right",
  });
  await menu.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".ant-layout-sider")).toContainText(
    "HOLDING REGISTERS 1 Copy",
  );
  await expect(page.locator("li.sheet-item--active")).toContainText(
    "HOLDING REGISTERS 1 Copy",
  );
  await expect(
    page.locator(".workspace-tabs .ant-tabs-tab-active"),
  ).toContainText("HOLDING REGISTERS 1 Copy");

  // Move Down：HOLDING REGISTERS 1 → 第二位。
  await sidebarItem(page, "HOLDING REGISTERS 1").click({
    button: "right",
  });
  await menu.getByRole("menuitem", { name: "Move Down" }).click();
  await expect(menu).toHaveCount(0);
  const names = page.locator(
    ".ant-layout-sider li.sheet-item .sheet-item__name",
  );
  await expect(names.nth(0)).toHaveText("HOLDING REGISTERS 1 Copy");
  await expect(names.nth(1)).toHaveText("HOLDING REGISTERS 1");

  // Delete "HOLDING REGISTERS 2"：确认弹窗后删除。
  await sidebarItem(page, "HOLDING REGISTERS 2").click({
    button: "right",
  });
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  const confirm = page.locator(".ant-modal-container:visible");
  await expect(confirm).toContainText("Delete table");
  await confirm
    .locator(".ant-btn-dangerous")
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page
      .locator(".ant-layout-sider li.sheet-item")
      .filter({ hasText: "HOLDING REGISTERS 2" }),
  ).toHaveCount(0);
});

test("Close Others confirm cancels without effect and applies on OK", async ({
  page,
}) => {
  await openApp(page);
  await addSheet(page);
  await addSheet(page);
  await expect(page.locator(".ant-layout-sider")).toContainText(
    "HOLDING REGISTERS 3",
  );

  // Cancel：不生效。
  await sidebarItem(page, "HOLDING REGISTERS 2").click({
    button: "right",
  });
  await page
    .getByRole("menuitem", { name: "Close Others" })
    .evaluate((el) => (el as HTMLElement).click());
  let confirm = page.locator(".ant-modal-container:visible");
  await expect(confirm).toContainText("Close Other Tables");
  await confirm
    .getByRole("button", { name: "Cancel" })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".ant-modal-container:visible")).toHaveCount(0);
  await expect(page.locator(".ant-layout-sider li.sheet-item")).toHaveCount(3);

  // OK：生效。
  await sidebarItem(page, "HOLDING REGISTERS 2").click({
    button: "right",
  });
  await page
    .getByRole("menuitem", { name: "Close Others" })
    .evaluate((el) => (el as HTMLElement).click());
  confirm = page.locator(".ant-modal-container:visible");
  await expect(confirm).toContainText("Close Other Tables");
  await confirm
    .locator(".ant-btn-primary")
    .evaluate((el) => (el as HTMLElement).click());
  // 非破坏性：侧边栏仍保留全部 3 张表，其他 2 张表变为关闭态。
  await expect(page.locator(".ant-layout-sider li.sheet-item")).toHaveCount(3);
  await expect(
    page.locator(".ant-layout-sider li.sheet-item--closed"),
  ).toHaveCount(2);
});

test("menu rename enters inline edit and updates title bar", async ({
  page,
}) => {
  await openApp(page);

  await sidebarItem(page, "HOLDING REGISTERS 1").click({
    button: "right",
  });
  await page
    .getByRole("menuitem", { name: "Rename" })
    .evaluate((el) => (el as HTMLElement).click());
  const input = page.locator(".sheet-sidebar__list .sheet-item__input");
  await expect(input).toBeVisible();
  await input.fill("Inverter A");
  await input.press("Enter");
  await expect(page.locator(".ant-layout-sider")).toContainText("Inverter A");
  await expect(page.locator(".mamep-header [aria-selected=true] .sheet-tab__label")).toHaveAttribute("title", "Workspace › Register tables › Inverter A");
  await expect(
    page.locator(".workspace-tabs .ant-tabs-tab-active"),
  ).toContainText("Inverter A");
});

test("tab bar context menu opens the sheet menu", async ({ page }) => {
  await openApp(page);

  // 右键标签页：打开与侧栏相同的表格菜单（标题栏无三点按钮）。
  await page
    .getByRole("tab", { name: "HOLDING REGISTERS 1" })
    .click({ button: "right" });
  const menu = page.locator(".ant-dropdown:not(.ant-dropdown-hidden)");
  await expect(menu).toContainText("Rename");
  await expect(menu).toContainText("Duplicate");
  await expect(menu).toContainText("Close Others");
  await expect(menu).toContainText("Close to the Right");
  await expect(menu).toContainText("Move Up");
  await expect(menu).toContainText("Move Down");
  await expect(menu).toContainText("Delete");

  await page
    .getByRole("menuitem", { name: "Duplicate" })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page.locator(".workspace-tabs .ant-tabs-tab-active"),
  ).toContainText("HOLDING REGISTERS 1 Copy");
  await expect(page.locator("li.sheet-item--active")).toContainText(
    "HOLDING REGISTERS 1 Copy",
  );
});

test("sidebar items can be reordered by drag and drop", async ({ page }) => {
  await openApp(page);
  await groupTablesByType(page);
  await addSheet(page);
  await expect(page.locator(".ant-layout-sider")).toContainText(
    "HOLDING REGISTERS 2",
  );

  await page.evaluate(() => {
    const items = Array.from(
      document.querySelectorAll(".ant-layout-sider li.sheet-item"),
    );
    const source = items[0];
    const target = items[1];
    if (source === undefined || target === undefined) {
      throw new Error("missing sidebar items");
    }
    const dt = new DataTransfer();
    source.dispatchEvent(
      new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }),
    );
    target.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      }),
    );
    target.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      }),
    );
  });

  const names = page.locator(
    ".ant-layout-sider li.sheet-item .sheet-item__name",
  );
  await expect(names.nth(0)).toHaveText("HOLDING REGISTERS 2");
  await expect(names.nth(1)).toHaveText("HOLDING REGISTERS 1");
});

test("tabs add, switch and close register table sheets", async ({ page }) => {
  await openApp(page);

  // 每个 Sheet 一个页签，初始激活 Sheet 1。
  await expect(
    page.getByRole("tab", { name: "HOLDING REGISTERS 1" }),
  ).toHaveAttribute("aria-selected", "true");

  // 页签栏不提供 "+" 新建入口（新建走侧边栏，避免与未来多表类型添加入口冲突）。
  await expect(
    page.locator(".workspace-tabs .ant-tabs-nav-list .ant-tabs-nav-add"),
  ).toHaveCount(0);

  // 侧边栏 "+" 新建 Sheet 2 并自动激活。
  await addHoldingTable(page);
  await expect(
    page.getByRole("tab", { name: "HOLDING REGISTERS 2" }),
  ).toHaveAttribute("aria-selected", "true");

  // 点击页签切换回 Sheet 1。
  await page
    .getByRole("tab", { name: "HOLDING REGISTERS 1" })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page.getByRole("tab", { name: "HOLDING REGISTERS 1" }),
  ).toHaveAttribute("aria-selected", "true");

  // 页签 "×" 关闭 Sheet 2：非破坏性关闭，无确认弹窗。
  await page
    .locator(".workspace-tabs .ant-tabs-tab", {
      hasText: "HOLDING REGISTERS 2",
    })
    .locator(".ant-tabs-tab-remove")
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page.getByRole("tab", { name: "HOLDING REGISTERS 2" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "HOLDING REGISTERS 1" }),
  ).toHaveCount(1);
  await expect(page.locator(".ant-modal-container:visible")).toHaveCount(0);

  // 侧边栏仍保留 Sheet 2（关闭态），点击后重新打开并激活。
  await expect(
    page.locator(".ant-layout-sider li.sheet-item.sheet-item--closed"),
  ).toContainText("HOLDING REGISTERS 2");
  await sidebarItem(page, "HOLDING REGISTERS 2").click();
  await expect(
    page.getByRole("tab", { name: "HOLDING REGISTERS 2" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.locator(".ant-layout-sider li.sheet-item--closed"),
  ).toHaveCount(0);
});
