/**
 * Android e2e 公共辅助（新增）。
 *
 * 与 `tcp-loop.spec.ts` 中内联的实现**语义一致**，只是抽出来供新的 RTU 用例复用；
 * 既有 TCP 用例保持原样（已全绿，不做无谓改动）。
 */
import { chromium, expect, type Browser, type Locator, type Page } from "@playwright/test";
import {
  CDP_PORT,
  clearAppData,
  forceStopApp,
  forwardDevtools,
  launchApp,
  removeTestForwards,
  requireDevice,
  waitForWebviewSocket,
} from "./adb";

export interface AppSession {
  browser: Browser;
  page: Page;
  consoleErrors: string[];
  /** 关闭 CDP 连接、撤销 adb 转发并停掉应用。 */
  close(): Promise<void>;
}

/**
 * 安装并启动应用，接上 WebView 的 CDP 通道，返回可直接断言的 page。
 * 不做 `adb reverse`（RTU 用例不需要；TCP 用例自行调用）。
 */
export async function openAppSession(): Promise<AppSession> {
  requireDevice();
  // 清空应用数据 → 干净工作区（避免跨运行残留的 profile/插件状态污染断言）。
  clearAppData();
  forceStopApp();
  launchApp();

  const socket = await waitForWebviewSocket();
  forwardDevtools(socket, CDP_PORT);

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const context = browser.contexts()[0];
  if (context === undefined) throw new Error("CDP 未返回 WebView context");
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));

  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));

  await page.waitForSelector(".register-table-tabs", { timeout: 60_000 });
  // 非 mock 启动自动弹出 Connection Settings（等动画完成再交互，防启动竞态）。
  await page.waitForSelector(".ant-modal-container:visible", {
    timeout: 30_000,
  });
  await page.waitForTimeout(1000);

  return {
    browser,
    page,
    consoleErrors,
    close: async () => {
      await browser.close();
      removeTestForwards();
      forceStopApp();
    },
  };
}

/** 首次启动或重载后，连接弹窗可能晚于表格挂载。等弹窗出现并取消后再操作主界面。 */
export async function dismissConnectionSettings(page: Page): Promise<void> {
  const modal = page.locator(".connection-settings");
  await expect(modal).toBeVisible({ timeout: 30_000 });
  await modal.getByRole("button", { name: /^(Cancel|取\s*消)$/ }).click();
  await expect(modal).toBeHidden();
}

/** WebView 中按 Escape 不一定关闭设置。移开鼠标，避免顶部提示悬停遮挡关闭按钮。 */
export async function closeSettings(page: Page): Promise<void> {
  const settings = page.locator(".settings-modal");
  await page.mouse.move(0, 0);
  await settings.locator(".ant-modal-close").click();
  await expect(settings).toBeHidden();
}

/** 首行填地址（默认表行地址为空，不填则读请求不会生成：RegisterTableService 直接报地址为空）。 */
export async function setRowAddress(
  page: Page,
  address: string,
): Promise<void> {
  // 注意：不能用 /^Address/ 正则——会匹配到工具栏「Address format」进制切换控件与「Address Adjust」控件。
  const cell = page.locator('[data-register-cell="address"]').first();
  await cell.click();
  const input = page.locator('[data-register-cell="address"]').first();
  await expect(input).toBeEditable({ timeout: 10_000 });
  // fill() 用原生 value setter 设置 DOM 值，React onChange 可能不触发（仓库既有踩坑）：
  // 用 pressSequentially 逐字符输入（真实键盘事件），确认受控值同步后再 Enter 提交。
  await input.fill("");
  await input.pressSequentially(address, { delay: 10 });
  await expect(input).toHaveValue(address);
  await input.press("Enter");
}

/** 首行点击 Read。 */
export async function readRow(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: /^Read row \d+\b/ })
    .first()
    .evaluate((element) => (element as HTMLElement).click());
}

/** 仅编辑首行 Data，不向从站写入。 */
export async function setRowData(page: Page, valueHex: string): Promise<void> {
  const cell = page.locator('[data-register-cell="data"]').first();
  await cell.click();
  const input = page.locator('[data-register-cell="data"]').first();
  await expect(input).toBeEditable({ timeout: 10_000 });
  await input.fill("");
  await input.pressSequentially(valueHex, { delay: 10 });
  await expect(input).toHaveValue(valueHex);
  await input.press("Enter");
}

/** 首行填 Data（HEX）并点击 Write。 */
export async function writeRow(page: Page, valueHex: string): Promise<void> {
  await setRowData(page, valueHex);
  await page
    .getByRole("button", { name: /^Write row \d+\b/ })
    .first()
    .evaluate((element) => (element as HTMLElement).click());
}

/** 附着已有 WebView 时无法重建带 hasTouch 的上下文，通过同一 CDP 会话发送触屏事件。 */
export async function tapControl(page: Page, control: Locator): Promise<void> {
  await expect(control).toBeVisible();
  await control.scrollIntoViewIfNeeded();
  const bounds = await control.boundingBox();
  if (!bounds) throw new Error("触摸目标未显示");
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

/** 桌面驱动留下的鼠标指针不能悬停在即将打开的触摸菜单内。 */
async function openWriteVerify(page: Page, option: "ON" | "OFF") {
  await page.mouse.move(0, 0);
  await tapControl(page, page.getByRole("button", { name: "Table", exact: true }));
  await tapControl(page, page.getByRole("menuitem", { name: /write verification/i }));
  return page.getByRole("menuitemradio").filter({ hasText: option === "ON" ? /^ON$/ : /^OFF$/ });
}

export async function expectWriteVerify(page: Page, option: "ON" | "OFF") {
  const item = await openWriteVerify(page, option);
  await expect(item).toHaveAttribute("aria-checked", "true");
  // 窄屏下菜单会盖住表头，仍由可见的表格按钮收起整个菜单。
  await tapControl(page, page.getByRole("button", { name: "Table", exact: true }));
  await expect(item).toBeHidden();
  await expect(page.getByRole("menu", { name: "Table", exact: true })).toBeHidden();
}

export async function setWriteVerify(page: Page, option: "ON" | "OFF") {
  await tapControl(page, await openWriteVerify(page, option));
  await expect(page.getByRole("menu", { name: "Table", exact: true })).toBeHidden();
  await expectWriteVerify(page, option);
}

/** 会话设置弹窗（启动时自动打开）。 */
export function connectionModal(page: Page) {
  return page.locator(".ant-modal-container");
}

/** 在弹窗内切到 Modbus RTU（协议分组仅在两种协议都支持时渲染）。 */
export async function selectRtuProtocol(page: Page): Promise<void> {
  await connectionModal(page)
    .getByText("Modbus RTU", { exact: true })
    .first()
    .click();
  await page.waitForTimeout(300);
}

/** 在弹窗内切到 Modbus TCP。 */
export async function selectTcpProtocol(page: Page): Promise<void> {
  await connectionModal(page)
    .getByText("Modbus TCP", { exact: true })
    .first()
    .click();
  await page.waitForTimeout(300);
}

/**
 * RTU 表单里的串口下拉（serialPorts: "enumerated" 分支）。
 * 注意：antd Select 非 search 模式下 placeholder 渲染为 span（不在 input 上），
 * 因此按 Form.Item 的 label 精确文本定位，而非 placeholder。
 */
export function serialPortSelect(page: Page) {
  return connectionModal(page)
    .locator(".ant-form-item")
    .filter({ hasText: "Port" })
    .locator(".ant-select")
    .first();
}

/** 打开串口下拉并返回下拉面板。 */
export async function openSerialPortDropdown(page: Page) {
  await serialPortSelect(page).click();
  const dropdown = page.locator(".ant-select-dropdown:visible").last();
  await expect(dropdown).toBeVisible({ timeout: 15_000 });
  return dropdown;
}

/** 点击弹窗内 CONNECT。 */
export async function clickConnect(page: Page): Promise<void> {
  await connectionModal(page)
    .locator(".ant-btn")
    .filter({ hasText: "CONNECT" })
    .click();
}

/** 使用测试环境指定的串口参数，等待手机 USB 授权与实际连接。 */
export async function connectUsbSerial(page: Page): Promise<Locator> {
  // 切到 RTU 并选择第一个枚举串口；不绑定具体驱动标签、VID/PID 或芯片型号。
  await selectRtuProtocol(page);
  const dropdown = await openSerialPortDropdown(page);
  const options = dropdown.locator(".ant-select-item-option");
  await expect(options.first()).toBeVisible({ timeout: 15_000 });
  await options.first().click();
  await expect(dropdown).toBeHidden();

  const baudRate = process.env.MAMEP_ANDROID_USB_BAUD_RATE;
  if (baudRate) {
    const speed = connectionModal(page).locator(".ant-select").filter({
      has: page.getByRole("combobox", { name: "Baud rate", exact: true }),
    });
    await speed.click();
    await page.locator(".ant-select-dropdown:visible").getByText(baudRate, { exact: true }).click();
    await expect(speed).toContainText(baudRate);
  }

  await clickConnect(page);

  // 连接成功：弹窗关闭 + 头部状态显示 Online（可能需用户在系统弹窗确认权限）。
  await expect(connectionModal(page)).toBeHidden({ timeout: 60_000 });
  const disconnectButton = page
    .locator(".mamep-header")
    .getByRole("button", { name: "Online · Disconnect" });
  await expect(disconnectButton).toBeVisible({ timeout: 30_000 });
  return disconnectButton;
}
