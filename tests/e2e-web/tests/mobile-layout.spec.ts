/**
 * 移动布局 E2E。
 *
 * 浏览器端以 900×800 视口（< 1024 断点）验证移动布局：侧栏 → 左抽屉、底部面板 → 底部抽屉、
 * 移动端不渲染 Splitter 的侧栏/底部面板面板、表格横向滚动 + 固定前两列 + 行高 44。
 * 桌面（≥1024）行为由既有用例（1600×900 视口）守住，本文件不重复。
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { installExecutablePlugin } from "./helpers/manual-plugins";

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

/**
 * 安装 Address Adjust 插件（地址变换由插件贡献，不再随包安装）。
 * 在**桌面视口**下安装（Settings 入口在窄视口下可能收进「更多」菜单）：
 * 先以默认视口进入应用 → 安装（同进程，同步能力必需）→ 再切到移动视口重载（已持久化）。
 */
async function installAddressAdjust(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(
    page.locator(".connection-cluster__button[data-conn-state='connected']"),
  ).toBeVisible({ timeout: 15000 });
  await installExecutablePlugin(page, {
    pluginId: "builtin-address-adjust",
    pluginName: "Address Adjust",
    executionMode: "same-process",
  });
}

test("移动顶栏显示设备与连接状态，侧栏打开连接设置", async ({ page }) => {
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
  await expect(header.getByRole("button", { name: "Connection settings" })).toHaveCount(0);
  await header.getByRole("button", { name: "Open table list" }).click();
  await page.locator(".sheet-sidebar--drawer").getByRole("button", { name: "Connection settings" }).click();
  await expect(page.getByRole("dialog", { name: "Connection Settings" })).toBeVisible();
});

test("手机窄屏顶栏保留设备名称与连接状态且不横向溢出", async ({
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

  const overflow = await header.evaluate(
    (element) => element.scrollWidth - element.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("移动布局：侧栏收起为左抽屉，选中表后自动关闭", async ({ page }) => {
  await openMobileApp(page);

  // 常驻侧栏不渲染（移动端由抽屉承担），Splitter 的侧栏面板同样不在 DOM。
  await expect(page.locator(".sheet-sidebar")).toHaveCount(0);
  // 单子面板的 Splitter 不渲染拖拽条（antd useResizable 循环 i < len-1）。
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

  await page.getByRole("button", { name: "Open panel" }).click();
  const panelDrawer = page.locator(
    ".ant-drawer:has(.mamep-mobile-drawer--panel)",
  );
  await expect(panelDrawer).toHaveClass(/ant-drawer-open/);
  // drawer 形态：不套折叠类，也不渲染折叠按钮（高度由抽屉控制）。
  await expect(panelDrawer.locator(".bottom-panel--drawer")).toBeVisible();
  await expect(panelDrawer.locator(".ant-tabs-tab").first()).toBeVisible();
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

  // 移动端 Type 控件使用原生 combobox：避免为整屏每行创建 AntD Select 树，
  // 同时保留键盘、触控与读屏语义。
  const typeSelect = firstRow.getByRole("combobox", { name: "Type" });
  await expect(typeSelect).toHaveJSProperty("tagName", "SELECT");
});

test("移动工具栏：低频配置收进 Table settings，主操作仍在工具栏", async ({
  page,
}) => {
  // Address Adjust 现为插件贡献：先安装（同进程）再切移动视口。
  await installAddressAdjust(page);
  await openMobileApp(page);

  const toolbar = page.locator(".table-toolbar");
  // 主操作保持直接可达（一步到位，不进面板）。
  await expect(toolbar.getByRole("button", { name: "Add Row" })).toHaveCount(0);
  await expect(toolbar.getByRole("button", { name: "Read All" })).toBeVisible();
  // 次要控件不在工具栏内（未展开时）。
  await expect(toolbar.getByRole("combobox", { name: "Slave Address" })).toBeVisible();
  await expect(toolbar.locator(".table-toolbar__radix")).toHaveCount(0);

  await toolbar
    .getByRole("button", { name: "Table settings", exact: true })
    .click();
  const panel = page.locator(".table-toolbar__settings");
  await expect(panel).toBeVisible();
  // 同一份控件在面板内可用：地址进制 / 编辑历史 / 写后回读 / 地址变换 / 恢复列布局。
  await expect(panel.locator(".table-toolbar__radix")).toBeVisible();
  await expect(panel.locator(".table-toolbar__slave")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Redo" })).toBeVisible();
  await expect(panel.locator(".table-toolbar__verify")).toBeVisible();
  await expect(panel.locator(".table-toolbar__adjust")).toBeVisible();

  // 面板内交互生效（地址进制切到 HEX）：antd Segmented 的可点元素是 .ant-segmented-item
  // （内部隐藏 input 不可点/不可见，getByRole("radio") 会解析到它而超时）。
  const radix = panel.locator(".table-toolbar__radix");
  await radix.locator(".ant-segmented-item", { hasText: "HEX" }).click();
  await expect(radix.locator(".ant-segmented-item-selected")).toHaveText("HEX");
});
