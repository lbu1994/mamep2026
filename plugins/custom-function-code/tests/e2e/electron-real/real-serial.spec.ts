import { expectCommFrame } from "@mamep2026/e2e-fixtures/comm-log";
import {
  createDesktopHarness,
  openConnectionSettings,
} from "@mamep2026/e2e-fixtures/desktop-app";
import { findPluginArtifact } from "@mamep2026/e2e-fixtures/plugin-projects";
import {
  groupTablesByType,
  setRadixHex,
} from "@mamep2026/e2e-fixtures/register-menus";
import {
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../..");
const CONNECTED_TIMEOUT = 15_000;
const PLUGIN_ID = "custom-function-code";
const GROUP_LABEL_PATTERN =
  /Custom FC 65H\/66H \(example plugin\)|自定义 65H\/66H（示例插件）/i;

test.skip(
  process.env.MAMEP_REAL !== "1",
  "真实端口测试需显式开启（MAMEP_REAL=1，由 pnpm test:e2e:electron:real 触发）",
);

function rtuConfig(): { port: string; baudRate: number; slaveAddress: number } {
  const raw = JSON.parse(
    readFileSync(path.join(REPO_ROOT, "config", "connections.json"), "utf8"),
  );
  const conn = raw.connections.find(
    (item: { id: string }) => item.id === "rtu-com4-master",
  );
  if (conn === undefined)
    throw new Error("config/connections.json 缺少 rtu-com4-master");
  return {
    port: conn.port,
    baudRate: conn.baudRate,
    slaveAddress: conn.slaveAddress,
  };
}

const activeTable = (page: Page) =>
  page.locator(".register-table-tabs .ant-tabs-content-active");

/** 首行填入地址（HEX 4 位）并提交。 */
async function setRowAddress(page: Page, addressHex: string): Promise<void> {
  await activeTable(page)
    .locator('[data-register-cell="address"]')
    .first()
    .click();
  const input = activeTable(page)
    .locator('[data-register-cell="address"]')
    .first();
  await expect(input).toBeEditable({ timeout: 5000 });
  await input.fill("");
  await input.pressSequentially(addressHex, { delay: 10 });
  await expect(input).toHaveValue(addressHex);
  await input.press("Enter");
  await expect(
    activeTable(page).locator('input[data-register-cell="address"]'),
  ).toHaveCount(0);
  await expect(
    activeTable(page).locator('[data-register-cell="address"]').first(),
  ).toHaveAttribute("data-committed-value", addressHex);
}

async function readRow(page: Page): Promise<void> {
  const button = activeTable(page)
    .getByRole("button", { name: /^(Read row |读取第 )/ })
    .first();
  await expect(button).toBeEnabled({ timeout: 5000 });
  await button.click();
}

async function writeRow(page: Page, valueHex: string): Promise<void> {
  await activeTable(page)
    .locator('[data-register-cell="data"]')
    .first()
    .click();
  const data = activeTable(page)
    .locator('[data-register-cell="data"]')
    .first();
  await expect(data).toBeEditable({ timeout: 5000 });
  await data.fill("");
  await data.pressSequentially(valueHex, { delay: 10 });
  await expect(data).toHaveValue(valueHex);
  await data.press("Enter");
  await expect(
    activeTable(page).locator('input[data-register-cell="data"]'),
  ).toHaveCount(0);
  await expect(
    activeTable(page).locator('[data-register-cell="data"]').first(),
  ).toHaveAttribute("data-committed-value", valueHex);
  const writeButton = activeTable(page)
    .getByRole("button", { name: /^(Write row |写入第 )/ })
    .first();
  await expect(writeButton).toBeEnabled({ timeout: 5000 });
  await writeButton.click();
}

async function setRtuTimeoutSelect(
  page: Page,
  modal: Locator,
  timeoutMs: number,
): Promise<void> {
  const select = modal
    .locator(".connection-settings__field")
    .filter({ hasText: /^(Timeout \(ms\)|超时（毫秒）)/ })
    .locator(".ant-select")
    .first();
  await select.click();
  await select.locator("input").fill(String(timeoutMs));
  const option = page
    .locator(".ant-select-dropdown:visible .ant-select-item-option")
    .filter({ hasText: new RegExp(`^${timeoutMs} ms$`) });
  await option.waitFor({ state: "visible", timeout: 10_000 });
  await option.click();
  await expect(select).toHaveText(new RegExp(`^${timeoutMs} ms$`));
}

async function installPlugin(
  page: Page,
  app: ElectronApplication,
  entryPath: string,
): Promise<void> {
  await app.evaluate(async ({ dialog }, filePath) => {
    (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog =
      async () => ({ canceled: false, filePaths: [filePath] });
  }, entryPath);

  await page
    .getByRole("button", { name: /^(Settings|设置)$/, exact: true })
    .evaluate((el) => (el as HTMLElement).click());
  await page.waitForSelector(".settings-modal:visible", { timeout: 5000 });
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: /^(Plugins|插件)$/ })
    .click();
  const section = page.getByTestId("plugin-manager");
  await expect(section).toBeVisible();
  await section
    .getByRole("button", { name: /Install Plugin|安装插件/i })
    .click();

  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: /Install this plugin\?|安装此插件？/ });
  await expect(confirm).toBeVisible();
  await confirm
    .getByRole("button", {
      name: /^(Authorize same-process execution and install|授权同进程执行并安装)$/,
    })
    .click();
  await expect(confirm).toBeHidden();
  await expect(section).toContainText("Custom Function Code");

  await page
    .locator(".settings-modal .ant-modal-close")
    .first()
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".settings-modal")).toBeHidden();
}

const consoleErrors: string[] = [];

test("真实串口安装插件并通过 FC65/FC66 读写", async () => {
  const harness = await createDesktopHarness("electron");
  try {
    const launched = await harness.launch();
    const page = launched.page;
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(`CONSOLE: ${message.text()}`);
    });
    page.on("pageerror", (error) =>
      consoleErrors.push(`PAGEERROR: ${String(error)}`),
    );

    const rtu = rtuConfig();
    await openConnectionSettings(page);
    const modal = page.locator(".ant-modal-container:visible");
    await expect(modal).toBeVisible();
    await modal
      .getByRole("combobox", { name: /^(Port|串口)$/ })
      .click();
    const portOption = page
      .locator(".ant-select-dropdown:visible .ant-select-item-option")
      .filter({ hasText: rtu.port });
    await portOption.waitFor({ state: "visible", timeout: 15_000 });
    await portOption.click();
    // 500ms：100ms 在 Electron 负载高时会把正常往返误判为超时。
    await setRtuTimeoutSelect(page, modal, 500);
    await modal
      .locator(".ant-btn")
      .filter({ hasText: /^(Connect|连接)$/ })
      .click();
    await expect(
      page.locator(".connection-cluster__button[data-conn-state='connected']"),
    ).toBeVisible({ timeout: CONNECTED_TIMEOUT });
    await expect(page.locator(".ant-modal-container:visible")).toHaveCount(0);
    await setRadixHex(page);

    // 前置：FC10 写保持寄存器 1 = 0x12AB，供 FC65 读回。
    await setRowAddress(page, "0001");
    await writeRow(page, "12AB");
    await expect(
      page.locator(".register-table__status-dot--success").first(),
    ).toBeVisible({ timeout: CONNECTED_TIMEOUT });

    // 基线：未安装插件时侧边栏无自定义功能码分组。
    await groupTablesByType(page);
    const groupButton = page.getByRole("button", {
      name: GROUP_LABEL_PATTERN,
      exact: true,
    });
    await expect(groupButton).toHaveCount(0);

    const artifact = findPluginArtifact(REPO_ROOT, PLUGIN_ID, `${PLUGIN_ID}.json`);
    await installPlugin(page, launched.app, artifact);
    await expect(groupButton.first()).toBeVisible({ timeout: CONNECTED_TIMEOUT });

    // 新建插件表：FC65 读保持寄存器 1 → 12AB。
    await groupButton.first().click();
    await expect(
      page.locator(".register-table-tabs .ant-tabs-tab-active"),
    ).toContainText(GROUP_LABEL_PATTERN);
    await setRadixHex(page);
    await page.getByRole("tab", { name: /^(Comm Log|通信日志)$/ }).click();
    await page.getByRole("button", { name: /Clear|清空/i }).click();
    const dataCell = () =>
      activeTable(page).locator('[data-register-cell="data"]').first();
    const okDot = () =>
      activeTable(page).locator(".register-table__status-dot--success").first();

    await setRowAddress(page, "0001");
    await readRow(page);
    await expectCommFrame(page, "rtu", "request", "01 65 00 01 00 01 DD C2");
    await expect(dataCell()).toHaveText("12AB", {
      timeout: CONNECTED_TIMEOUT,
    });

    // FC66 写保持寄存器 3 = 0xABCD。
    await setRowAddress(page, "0003");
    await writeRow(page, "ABCD");
    await expectCommFrame(
      page,
      "rtu",
      "request",
      "01 66 00 03 00 01 02 AB CD 9F C8",
    );
    await expect(okDot()).toBeVisible({ timeout: CONNECTED_TIMEOUT });
  } finally {
    await harness.dispose();
  }
});

test.afterAll(() => {
  expect(consoleErrors).toEqual([]);
});
