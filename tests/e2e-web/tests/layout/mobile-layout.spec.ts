import { openCommandMenu, setRadixHex } from "@mamep2026/e2e-fixtures/register-menus";
/**
 * 移动布局 E2E。
 *
 * 浏览器端以 900×800 视口（< 1024 断点）验证移动布局：侧栏 → 左抽屉、底部面板 → 底部抽屉、
 * 移动端不渲染桌面侧栏和底部面板，表格横向滚动 + 固定前两列 + 行高 44。
 * 桌面（≥1024）行为由既有用例（1600×900 视口）守住，本文件不重复。
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

/** 移动布局视口（断点 1023px 之下）。 */
const MOBILE_VIEWPORT = { width: 900, height: 800 };
const PHONE_VIEWPORT = { width: 390, height: 844 };

async function openMobileApp(page: Page): Promise<void> {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto(BASE_URL);
  await expect(
    page.locator(".connection-cluster__button[data-conn-state='connected']"),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
}

test("移动顶栏显示设备与协议，点击设备打开设置并保持连接", async ({ page }) => {
  await openMobileApp(page);

  const header = page.locator(".mamep-header");
  const connectionButton = header.locator(".connection-cluster__button");

  // 视觉只显示状态；完整可访问名称仍保留断开动作，连接设置保持独立入口。
  await expect(connectionButton).toHaveAttribute(
    "data-conn-state",
    "connected",
  );
  await expect(connectionButton).toHaveAttribute(
    "data-conn-action",
    "disconnect",
  );
  await expect(connectionButton).toHaveAccessibleName("Online · Disconnect");
  await expect(
    connectionButton.locator(".connection-cluster__state"),
  ).toHaveText("Online");
  await expect(connectionButton.locator(".anticon-disconnect")).toHaveCount(0);

  await expect(header.locator(".mamep-header__device")).toHaveText("Simulated device");
  const target = header.getByRole("button", { name: "Connection Settings" });
  await expect(target).toContainText("RTU");
  await target.click();
  await expect(page.getByRole("dialog", { name: "Connection Settings" })).toBeVisible();
  await expect(connectionButton).toHaveAttribute("data-conn-state", "connected");
});

test("手机窄屏收起设备名称，活动标签与连接状态同排且不横向溢出", async ({
  page,
}) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto(BASE_URL);

  const header = page.locator(".mamep-header");
  const connectionButton = header.locator(".connection-cluster__button");
  await expect(connectionButton).toHaveAttribute(
    "data-conn-state",
    "connected",
    { timeout: 15000 },
  );
  await expect(connectionButton).toHaveAccessibleName("Online · Disconnect");
  await expect(
    connectionButton.locator(".connection-cluster__state"),
  ).toHaveText("Online");
  await expect(
    header.locator(".mamep-header__device"),
  ).toHaveText("Simulated device");

  await expect(header.locator(".mamep-header__device")).toBeHidden();
  await expect(header.getByRole("tab", { selected: true })).toBeInViewport({ ratio: 0.99 });
  await expect(connectionButton).toBeInViewport({ ratio: 0.99 });
  const overflow = await header.evaluate(
    (element) => element.scrollWidth - element.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  const target = header.getByRole("button", { name: "Connection Settings" });
  await expect(target).toHaveCSS("width", "44px");
  await expect(target).toHaveCSS("height", "44px");
  await expect(target.locator("svg").first()).toBeVisible();
  await expect(target).toHaveAccessibleDescription("Simulated device · Modbus RTU · Online");
  await target.click();
  await expect(page.getByRole("dialog", { name: "Connection Settings" })).toBeVisible();
  await expect(connectionButton).toHaveAttribute("data-conn-state", "connected");
});

test("移动布局：侧栏收起为左抽屉，选中表后自动关闭", async ({ page }) => {
  await openMobileApp(page);

  // The drawer replaces the desktop sidebar and its resize handle.
  await expect(page.locator(".sheet-sidebar")).toHaveCount(0);
  await expect(page.locator(".sidebar-panel__resize")).toHaveCount(0);
  await expect(page.locator(".mamep-main .ant-splitter-bar")).toHaveCount(0);

  // 汉堡按钮打开表列表抽屉。
  // antd v6：`className` 落在 .ant-drawer-section（内容面板），开合状态类在 root .ant-drawer。
  await page.getByRole("button", { name: "Open table list" }).click();
  const sidebarDrawer = page.locator(
    ".ant-drawer:has(.mamep-mobile-drawer--sidebar)",
  );
  await expect(sidebarDrawer).toHaveClass(/ant-drawer-open/);
  await expect(
    sidebarDrawer.locator(
      ".mamep-mobile-drawer--sidebar .sheet-sidebar--drawer",
    ),
  ).toBeVisible();
  await expect(sidebarDrawer.getByRole("button", { name: "Connection Settings" })).toHaveCount(0);
  const sheetItems = sidebarDrawer.locator(".ant-menu-item");
  await expect(sheetItems.first()).toBeVisible();

  // 选中一张表 → 抽屉自动收起（移动端没有常驻侧栏，避免遮挡表格）。
  await sheetItems.first().click();
  await expect(sidebarDrawer).not.toHaveClass(/ant-drawer-open/, {
    timeout: 10000,
  });
  await expect(page.locator(".register-table-tabs")).toBeVisible();
});

test("移动布局：底部面板成为底部抽屉", async ({ page }) => {
  await openMobileApp(page);

  // 常驻底部面板不渲染。
  await expect(page.locator(".bottom-panel")).toHaveCount(0);

  const launcher = page.getByRole("button", { name: "Expand panel" });
  await expect(page.locator(".mamep-header .panel-launcher")).toHaveCount(0);
  await expect(launcher).toBeInViewport({ ratio: 1 });
  await launcher.click();
  await expect(launcher).toBeHidden();
  const panelDrawer = page.locator(
    ".ant-drawer:has(.mamep-mobile-drawer--panel)",
  );
  await expect(panelDrawer).toHaveClass(/ant-drawer-open/);
  // drawer 形态：不套折叠类，也不渲染折叠按钮（高度由抽屉控制）。
  await expect(panelDrawer.locator(".bottom-panel--drawer")).toBeVisible();
  await expect(panelDrawer.locator(".ant-tabs-tab").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panelDrawer).not.toHaveClass(/ant-drawer-open/);
  await expect(panelDrawer.locator(".bottom-panel--drawer")).toBeHidden();
  await expect(launcher).toBeFocused();
  await page.keyboard.press("Control+Alt+l");
  await expect(panelDrawer.getByRole("tab", { name: "Comm Log", selected: true })).toBeVisible();
  await expect(launcher).toBeHidden();
});

test("窄屏抽屉切换标签不改写桌面底栏显隐", async ({ page }) => {
  await openMobileApp(page);
  const desktop = { width: 1366, height: 768 };
  const launcher = page.getByRole("button", { name: "Expand panel" });
  await page.setViewportSize(desktop);
  await page.getByRole("button", { name: "Hide panel" }).click();
  await page.setViewportSize(MOBILE_VIEWPORT);
  await launcher.click();
  await page.getByRole("tab", { name: "Notes" }).click();
  await page.keyboard.press("Escape");
  await expect(launcher).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(page.locator(".sheet-sidebar")).toBeVisible();
  await expect(launcher).toBeVisible();
  await launcher.click();
  await expect(page.getByRole("tab", { name: "Notes", selected: true })).toBeVisible();
});

test("窄屏悬浮按钮固定在右下角，虚拟表最后一行能完整滚到按钮上方", async ({ page }) => {
  await openMobileApp(page);
  await page.setViewportSize(PHONE_VIEWPORT);
  const launcher = page.getByRole("button", { name: "Expand panel" });
  const card = page.locator(".register-table-wrap");
  const bounds = await card.boundingBox();
  const button = await launcher.boundingBox();
  if (!bounds || !button) throw new Error("表格或悬浮按钮未显示");
  expect(bounds.x + bounds.width - button.x - button.width).toBeCloseTo(16, 0);
  expect(bounds.y + bounds.height - button.y - button.height).toBeCloseTo(16, 0);
  await page.locator(".ant-table-tbody-virtual-holder").hover();
  await page.mouse.wheel(0, 2000);
  const last = page.locator(".register-table__row--last");
  await expect(last).toBeInViewport({ ratio: 0.1 });
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => last.evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThan(button.y);
  expect(await launcher.boundingBox()).toEqual(button);
});

test("移动表格：横向滚动 + 无固定列 + 行高 44", async ({ page }) => {
  await openMobileApp(page);

  const sheet = page.locator(".register-table-tabs .ant-tabs-content-active");
  await expect(sheet.locator(".ant-table-tbody")).toBeVisible();

  // 横向可滚动（scroll.x=960 > 900 视口）。虚拟表与普通表使用的 antd 内部滚动节点不同，
  // 因此直接断言活动表内存在水平溢出容器，不绑定某一版本的 class 名。
  const scrollable = await sheet.evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>("*")).some(
      (element) => element.scrollWidth > element.clientWidth + 1,
    ),
  );
  expect(scrollable).toBe(true);

  // 窄屏**不做任何列固定**（用户决策）：固定列在多列横滑时占用可视宽度且
  // 与触摸横滑手势争抢，故与桌面一致都不固定。
  // antd v6 固定列会带 `ant-table-cell-fix*` 类（v5 的 -fix-left 在 v6 已不存在）。
  await expect(sheet.locator('[class*="ant-table-cell-fix"]')).toHaveCount(0);

  // 移动端行高 44px（触摸目标；桌面为 39/45px）。
  const firstRow = sheet.locator(".ant-table-tbody [data-row-key]").first();
  const cell = firstRow.locator(".ant-table-cell").first();
  await expect(cell).toHaveCSS("height", "44px");

  // 首次展开前 Type 控件使用轻量按钮，避免为整屏每行挂载级联选择器，
  // 同时保留键盘、触控与读屏语义。
  const typeSelect = firstRow.getByRole("combobox", { name: "Type" });
  await expect(typeSelect).toHaveJSProperty("tagName", "BUTTON");
  await expect(typeSelect).toHaveAttribute("aria-expanded", "false");
});

test("移动工具栏：表格配置与通信操作分组，从站地址在工具栏", async ({
  page,
}) => {
  await openMobileApp(page);

  const toolbar = page.locator(".register-table__summary:visible");
  await expect(toolbar.getByRole("button", { name: "Add Row" })).toHaveCount(0);
  await expect(toolbar.getByRole("combobox", { name: /slave address/i })).toBeVisible();
  const commMenu = await openCommandMenu(page, "Comm");
  await expect(commMenu.getByRole("menuitem", { name: /Read All/ })).toBeVisible();
  const menu = await openCommandMenu(page, "Table");
  for (const name of [/Undo/, /Redo/, /write verification/i, /Auto-fit Columns/]) {
    await expect(menu.getByRole("menuitem", { name })).toBeVisible();
  }
  await setRadixHex(page);

});
