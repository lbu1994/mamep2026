import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  calculatorView,
  install,
  openCalculator,
  checkCalculation,
  openSettings,
  closeSettings,
  waitForBrowserSave,
} from "../helpers";

const invalidHex = "HEX requires complete byte pairs without a 0x prefix.";

async function expectNotice(
  page: Page,
  level: "success" | "error",
  text: string,
  subject = "CRC Calculator",
) {
  const toast = page.locator(`.page-notification .ant-message-${level}`);
  await expect(toast.locator(".message-content__body")).toHaveText(text);
  await expect(toast.locator(".message-content__subject")).toHaveText(subject);
  const record = page.locator(".message-list .log-row").filter({ hasText: text });
  await expect(record).toHaveCount(1);
  await expect(record.locator(".log-row__level")).toHaveText(level);
  await expect(record.locator(".message-content__subject")).toHaveText(subject);
  await expect(record.locator(".message-content__body")).toHaveText(text);
  await expect(calculatorView(page).getByRole("alert")).toHaveCount(0);
}

test("the calculator and register tables share the tab bar and content card", async ({ page }) => {
  await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`);
  const tabs = page.locator(".register-table-tabs");
  const bar = page.locator(".mamep-header .workspace-tabs > .ant-tabs-nav");
  const card = tabs.locator(":scope > .ant-tabs-body-holder");
  const selected = bar.locator(".ant-tabs-tab-active");
  const header = card.locator(".ant-tabs-content-active .ant-table-header");
  await expect(header).toBeVisible({ timeout: 30_000 });
  await install(page);
  const tableName = await selected.locator(".sheet-tab__label").textContent();
  if (!tableName) throw new Error("Missing table name");

  async function appearance() {
    return {
      bar: await bar.evaluate((el) => ({ top: el.getBoundingClientRect().top, height: el.clientHeight })),
      card: await card.boundingBox(),
      cardRadius: await card.evaluate((node) => getComputedStyle(node).borderRadius),
      background: await bar.evaluate((node) => getComputedStyle(node).backgroundColor),
      capsule: await selected.evaluate((node) => {
        const style = getComputedStyle(node);
        return [style.backgroundColor, style.color, style.borderRadius, style.height];
      }),
    };
  }

  await expect(card).toHaveCSS("border-radius", "14px");
  await expect(header).toHaveCSS("border-radius", "0px");
  await expect(card.locator(".register-table__summary")).toHaveCSS("border-radius", "0px");
  await expect(selected).toHaveCSS("border-radius", "999px");
  const table = await appearance();
  expect(table.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(table.capsule[0]).not.toBe(table.background);
  await openCalculator(page);
  await expect.poll(appearance).toEqual(table);

  await page.setViewportSize({ width: 390, height: 844 });
  const picker = page.getByRole("button", { name: "Switch tab" });
  const list = page.getByRole("dialog", { name: "Switch tab" });
  await expect(selected).toHaveCSS("height", "44px");
  await picker.click();
  await list.locator("button[aria-current]").filter({ hasText: tableName }).click();
  await expect(header).toBeVisible();
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  const narrowTable = await appearance();
  await picker.click();
  await list.locator("button[aria-current]").filter({ hasText: "CRC Calculator" }).click();
  await expect(selected).toContainText("CRC Calculator");
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  await expect.poll(appearance).toEqual(narrowTable);
});

test("installed calculator keeps one tab, calculates, validates and restores input", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`,
  );
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await install(page);
  await checkCalculation(page);
  await expect(page.getByRole("tab", { name: "CRC Calculator" }).locator('[data-icon="tool"]')).toBeVisible();
  await addHoldingTable(page);
  await expect(
    page.getByRole("tab", { name: "CRC Calculator", exact: true }),
  ).toHaveAttribute("aria-selected", "false");
  await openCalculator(page);
  await expect(page.getByRole("tab", { name: "CRC Calculator" })).toHaveCount(
    1,
  );
  await calculatorView(page)
    .getByLabel("Input data", { exact: true })
    .fill("0");
  await expect(
    calculatorView(page).getByLabel("HEX", { exact: true }),
  ).toHaveValue("");
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  await expectNotice(page, "error", invalidHex);
  await checkCalculation(page);
  await waitForBrowserSave(page);
  await page.reload();
  await openCalculator(page);
  await expect(
    calculatorView(page).getByLabel("Input data", { exact: true }),
  ).toHaveValue("31 32 33 34 35 36 37 38 39");
  await expect(
    calculatorView(page).getByLabel("HEX", { exact: true }),
  ).toHaveValue("");
  await openSettings(page);
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: "Plugins" })
    .click();
  const row = page
    .getByTestId("plugin-manager")
    .locator(".ant-listy-item")
    .filter({ hasText: "CRC Calculator" });
  await row.getByRole("button", { name: "Uninstall", exact: true }).click();
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await confirm.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(confirm).toBeHidden();
  await closeSettings(page);
  await expect(page.getByRole("tab", { name: "CRC Calculator" })).toHaveCount(
    0,
  );
  expect(errors).toEqual([]);
});

test("the calculator fills the tab and gives extra height to the editor", async ({ page }) => {
  await page.setViewportSize({ width: 1420, height: 851 });
  await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`);
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
  await install(page);
  await openCalculator(page);
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await expect(page.locator(".sheet-sidebar__tools")).toBeHidden();

  const tool = calculatorView(page);
  const region = tool.getByRole("region", { name: "CRC Calculator", exact: true });
  const results = tool.getByRole("region", { name: "Results", exact: true });
  const editor = tool.getByLabel("Input data", { exact: true });
  await expect.poll(async () => {
    const area = await region.boundingBox();
    const card = await results.boundingBox();
    if (!area || !card) return Infinity;
    return Math.max(
      Math.abs(card.x - area.x),
      Math.abs(area.x + area.width - card.x - card.width),
      Math.abs(area.y + area.height - card.y - card.height),
    );
  }).toBeLessThanOrEqual(20);

  const readings = tool.locator(".plugin-tool__reading");
  await expect(readings).toHaveCount(6);
  const parameterOffsets = () =>
    readings.evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().top));
  const offsets = await parameterOffsets();
  const outputs = results.locator(".plugin-tool__output");
  await expect(outputs).toHaveCount(3);
  expect(await outputs.evaluateAll((items) =>
    new Set(items.map((item) => item.getBoundingClientRect().top)).size,
  )).toBe(1);
  const height = await editor.evaluate((element) => element.clientHeight);
  await page.setViewportSize({ width: 1420, height: 1051 });
  await expect.poll(() => editor.evaluate((element) => element.clientHeight))
    .toBeGreaterThanOrEqual(height + 199);
  expect(await parameterOffsets()).toEqual(offsets);
  await page.setViewportSize({ width: 1420, height: 460 });
  await results.scrollIntoViewIfNeeded();
  await expect(results).toBeInViewport({ ratio: 0.99 });
});

test("format capsules support keyboard selection and keep the result in sync", async ({ page }) => {
  await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`);
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
  await install(page);
  await checkCalculation(page);
  const tool = calculatorView(page);
  const bits = tool.locator(".plugin-tool__bits [data-bit]");
  expect(await bits.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-bit")).join("")))
    .toBe("0100101100110111");
  const encoding = tool.getByLabel("Character encoding", { exact: true });
  await expect(encoding).toBeHidden();
  await tool.getByRole("radio", { name: /^HEX/ }).press("ArrowRight");
  const text = tool.getByRole("radio", { name: /^Text/ });
  await expect(text).toBeChecked();
  await expect(encoding).toBeVisible();
  await expect(bits).toHaveCount(0);
  await text.press("ArrowRight");
  await expect(tool.getByRole("radio", { name: /^Base64/ })).toBeChecked();
  await expect(encoding).toBeHidden();
  await tool.getByLabel("Input data", { exact: true }).fill("MTIzNDU2Nzg5");
  await tool.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(tool.getByLabel("HEX", { exact: true })).toHaveValue("4B37");
});

test("binary file input preserves bytes and supports cancellation", async ({
  page,
}) => {
  await page.goto(
    `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`,
  );
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await install(page);
  await openCalculator(page);
  const formats = calculatorView(page).getByRole("radiogroup", { name: "Input format" });
  await expect(formats.getByRole("radio", { name: /^HEX/ })).toBeChecked();
  const fileOption = formats.getByRole("radio", { name: /^File/ });
  await expect(fileOption).toBeVisible();
  await fileOption.check();
  await expect(fileOption).toBeChecked();
  await expect(
    calculatorView(page).getByRole("button", { name: "Choose file" }),
  ).toBeVisible();
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  await expectNotice(page, "error", "Choose a file first.");
  const chooser = page.waitForEvent("filechooser");
  await calculatorView(page)
    .getByRole("button", { name: "Choose file" })
    .click();
  await (
    await chooser
  ).setFiles({
    name: "bytes.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.from([0, 255, 128, 1]),
  });
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  // Independent Modbus CRC reference for 00 FF 80 01.
  await expect(
    calculatorView(page).getByLabel("HEX", { exact: true }),
  ).toHaveValue("1490");
  const largeChooser = page.waitForEvent("filechooser");
  await calculatorView(page)
    .getByRole("button", { name: "Choose file" })
    .click();
  await (
    await largeChooser
  ).setFiles({
    name: "large.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(4 * 1024 * 1024, 0x55),
  });
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  await calculatorView(page)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(
    calculatorView(page).getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveCount(0);
  await expect(
    calculatorView(page).getByLabel("HEX", { exact: true }),
  ).toHaveValue("");
});

test("repeated invalid edits and clipboard failure use host notifications", async ({ page }) => {
  await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`);
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
  await install(page);
  await checkCalculation(page);
  const tool = calculatorView(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: () => Promise.reject(new Error("Clipboard access denied")),
    });
  });
  await tool.getByRole("button", { name: "Copy HEX", exact: true }).click();
  await expectNotice(page, "error", "Could not copy. Select the result and copy it manually.");
  await expect(tool.getByLabel("HEX", { exact: true })).toHaveValue("4B37");

  const algorithm = tool.getByLabel("Algorithm", { exact: true });
  await algorithm.click();
  await algorithm.fill("Custom");
  await tool.getByTitle("Custom", { exact: true }).click();
  const init = tool.getByLabel("INIT (HEX)", { exact: true });
  const invalidInit = "INIT must be a HEX value within the selected width.";
  await init.fill("Z");
  await expectNotice(page, "error", invalidInit);
  await init.fill("ZZ");
  const calculate = tool.getByRole("button", { name: "Calculate", exact: true });
  await expect(calculate).toBeEnabled();
  await init.fill("0000");
  await calculate.click();
  await expect(tool.getByLabel("HEX", { exact: true })).toHaveValue("BB3D");
  const failures = page.locator(".message-list .log-row").filter({ hasText: invalidInit });
  await expect(failures).toHaveCount(1);
  await init.fill("Z");
  await expect(failures).toHaveCount(2);
});

test("custom parameters and theme tokens work in a narrow layout", async ({
  page,
}, testInfo) => {
  await page.goto(
    `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`,
  );
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await install(page);
  await checkCalculation(page);
  const parameters = calculatorView(page).getByRole("region", {
    name: "Parameters",
    exact: true,
  });
  await expect(
    parameters
      .locator("dl")
      .filter({ hasText: "INIT (HEX)" })
      .getByRole("definition"),
  ).toHaveText("FFFF");
  await page.screenshot({ path: testInfo.outputPath("calculator-preset.png") });
  await calculatorView(page).getByLabel("Algorithm", { exact: true }).click();
  await calculatorView(page)
    .getByLabel("Algorithm", { exact: true })
    .fill("Custom");
  await calculatorView(page).getByTitle("Custom", { exact: true }).click();
  await calculatorView(page)
    .getByLabel("INIT (HEX)", { exact: true })
    .fill("0000");
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  // MODBUS with zero INIT is CRC-16/ARC.
  await expect(
    calculatorView(page).getByLabel("HEX", { exact: true }),
  ).toHaveValue("BB3D");
  const inputPanel = calculatorView(page).getByRole("region", {
    name: "Input",
    exact: true,
  });
  const results = calculatorView(page).getByRole("region", {
    name: "Results",
    exact: true,
  });
  const inputBounds = await inputPanel.boundingBox();
  const parameterBounds = await parameters.boundingBox();
  const resultBounds = await results.boundingBox();
  if (!inputBounds || !parameterBounds || !resultBounds)
    throw new Error("Tool sections are missing.");
  expect(parameterBounds.x).toBeGreaterThan(inputBounds.x + inputBounds.width);
  expect(resultBounds.x).toBe(inputBounds.x);
  const fontSize = (field: Locator) =>
    field.evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).fontSize),
    );
  expect(
    await fontSize(results.getByLabel("HEX", { exact: true })),
  ).toBeGreaterThan(await fontSize(results.getByLabel("BIN", { exact: true })));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const copy = results.getByRole("button", { name: "Copy HEX", exact: true });
  await copy.click();
  await expectNotice(page, "success", "Copied HEX");
  await expect(copy).toBeEnabled();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "BB3D",
  );
  await page.screenshot({ path: testInfo.outputPath("calculator-light.png") });
  const region = calculatorView(page).getByRole("region", {
    name: "CRC Calculator",
    exact: true,
  });
  const light = await region.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await openSettings(page);
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: "Appearance", exact: true })
    .click();
  await page
    .locator(".settings-modal .ant-segmented-item-label")
    .filter({ hasText: "Dark" })
    .first()
    .click();
  await closeSettings(page);
  await expect(page.locator("html")).toHaveAttribute(
    "data-mamep-theme",
    "dark",
  );
  await expect
    .poll(() =>
      region.evaluate((element) => getComputedStyle(element).backgroundColor),
    )
    .not.toBe(light);
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  await toggle.click();
  await expect(page.locator(".sheet-sidebar__tools")).toBeHidden();
  await toggle.click();
  await expect(page.locator(".sheet-sidebar__tools")).toBeVisible();
  await expect(region).toBeVisible();
  await expect(parameters.getByLabel("INIT (HEX)", { exact: true })).toHaveValue("0000");
  await page.screenshot({ path: testInfo.outputPath("calculator-dark.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(region).toBeVisible();
  expect(
    await region.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await expect
    .poll(async () => {
      const input = await inputPanel.boundingBox();
      const params = await parameters.boundingBox();
      return (
        input !== null && params !== null && params.y >= input.y + input.height
      );
    })
    .toBe(true);
  // The shared shell remounts the tool at its mobile breakpoint.
  await expect(
    calculatorView(page).getByLabel("INIT (HEX)", { exact: true }),
  ).toHaveValue("0000");
  await expect(
    calculatorView(page).getByLabel("Input data", { exact: true }),
  ).toHaveValue("31 32 33 34 35 36 37 38 39");
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  await results.scrollIntoViewIfNeeded();
  await expect(results.getByLabel("HEX", { exact: true })).toHaveValue("BB3D");
  await page.screenshot({
    path: testInfo.outputPath("calculator-dark-mobile.png"),
  });
  const algorithm = calculatorView(page).getByLabel("Algorithm", {
    exact: true,
  });
  await algorithm.click();
  await algorithm.fill("CRC-64/ECMA-182");
  await calculatorView(page)
    .getByTitle("CRC-64/ECMA-182", { exact: true })
    .click();
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  await expect(results.getByLabel("HEX", { exact: true })).toHaveValue(
    "6C40DF5F0B497347",
  );
  const binary = results.getByLabel("BIN", { exact: true });
  await expect(binary).toHaveValue(/^[01]{64}$/);
  await expect
    .poll(() =>
      binary.evaluate((element) => {
        const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
        return (
          element.scrollWidth <= element.clientWidth &&
          element.scrollHeight <= element.clientHeight + 1 &&
          element.clientHeight >= 2 * lineHeight
        );
      }),
    )
    .toBe(true);
});

test("switching to Chinese localizes the active calculator and its validation error", async ({
  page,
}) => {
  await page.goto(
    `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`,
  );
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await install(page);
  await openCalculator(page);
  const input = calculatorView(page).getByRole("textbox", {
    name: "Input data",
    exact: true,
  });
  await input.fill("F");
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  await expectNotice(page, "error", invalidHex);
  await openSettings(page);
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: "Appearance" })
    .click();
  await page.getByTestId("settings-language-select").click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText("中文", { exact: true })
    .click();
  await closeSettings(page);
  const tool = calculatorView(page).getByRole("region", {
    name: "CRC 计算器",
    exact: true,
  });
  await expect(tool.getByRole("heading", { name: "计算结果" })).toBeVisible();
  const notices = page
    .locator(".message-list .message-content")
    .filter({ has: page.locator(".message-content__subject", { hasText: /^CRC / }) })
    .locator(".message-content__body");
  await expect(notices).toHaveText([invalidHex]);
  await tool.getByRole("button", { name: "计算", exact: true }).click();
  await expectNotice(
    page,
    "error",
    "HEX 输入须每两位组成一个字节，请去掉 0x 前缀。",
    "CRC 计算器",
  );
  await tool
    .getByLabel("输入数据", { exact: true })
    .fill("31 32 33 34 35 36 37 38 39");
  await tool.getByRole("button", { name: "计算", exact: true }).click();
  await expect(tool.getByLabel("HEX", { exact: true })).toHaveValue("4B37");
  await expect(tool.getByRole("status")).toHaveText("已计算");
  await expect(
    tool.getByRole("button", { name: "复制 HEX", exact: true }),
  ).toBeEnabled();
});
