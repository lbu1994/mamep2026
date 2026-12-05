import { writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { expect, test, type Page } from "./helpers/test";
import { waitForAutosave } from "./helpers/autosave";
import {
  installExecutablePlugin,
  installPluginFile,
} from "./helpers/manual-plugins";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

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
  //地址变换由插件提供（不再随包安装）——先手动安装，
  // 并在确认框中授权「同进程执行」（隔离线程无法提供同步变换）。
  await installExecutablePlugin(page, {
    pluginId: "builtin-address-adjust",
    pluginName: "Address Adjust",
    executionMode: "same-process",
  });
  return errors;
}

/** 打开 Table settings 并返回其中的 Address Adjust Segmented（每表独立）。 */
async function adjustControl(page: Page) {
  const activeTable = page.locator(
    ".register-table-tabs .ant-tabs-content-active",
  );
  const trigger = activeTable.getByRole("button", {
    name: "Table settings",
    exact: true,
  });
  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.click();
  }
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect
    .poll(() => page.locator(".table-toolbar__settings:visible").count())
    .toBe(1);
  const panel = page.locator(".table-toolbar__settings:visible");
  await expect(panel).toBeVisible();
  return panel.locator(".table-toolbar__adjust");
}

test("toolbar shows Address Adjust defaulting to OFF（Connection Settings 已移除全局项）", async ({
  page,
}) => {
  const errors = await openApp(page);
  const container = await adjustControl(page);
  await expect(container).toContainText("Address Adjust");
  // 默认选中 OFF（antd Segmented 恒渲染 OFF/ON 两项，用 selected 类断言选中态）。
  await expect(container.locator(".ant-select-content")).toHaveText("OFF");

  // Connection Settings 弹窗不再包含 Address Adjust（全局选项已移出核心）。
  await page
    .getByRole("button", { name: "Connection settings" })
    .evaluate((el) => (el as HTMLElement).click());
  const modal = page.locator(".ant-modal-container:visible");
  await expect(modal).toContainText("Connection Settings");
  await expect(modal).not.toContainText("Address Adjust");
  await modal
    .locator(".ant-modal-close")
    .evaluate((el) => (el as HTMLElement).click());

  expect(errors).toEqual([]);
});

// Frame mapping and underflow are covered by plugins/address-adjust/src/session-integration.test.ts.

test("Address Adjust 每表独立且刷新后恢复", async ({ page }, info) => {
  await openApp(page);
  const container = await adjustControl(page);
  const fixtureManifest = {
    id: "secondary-mapping",
    name: "Second mapper",
    apiVersion: "0.0",
    version: "1.0.0",
    description: "Adds a configurable offset",
    platform: { web: true, node: false },
    permissions: [],
    requiredCapabilities: [],
    executionRequirements: { version: 1, requiredExecution: "same-process" },
    translations: { "en-US": { offsetTitle: "Offset mapping" } },
    contributes: {
      addressTransform: {
        id: "offset-fixture",
        protocol: "rtu",
        titleKey: "offsetTitle",
        defaultConfig: { enabled: true, parameters: { offset: 2 } },
      },
    },
  };
  const entrySource = `export const manifest = ${JSON.stringify(fixtureManifest)};
    export function activate(ctx) {
      ctx.registries.addressTransform.register({id:"offset-fixture", protocol:"rtu",
        apply(value, params) { return {ok:true,value:value+params.offset}; }});
    }`;
  const filePath = info.outputPath("unrelated-fixture.json");
  await writeFile(
    filePath,
    JSON.stringify({
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest: fixtureManifest,
      entrySource,
      integrity: {
        algorithm: "SHA-256",
        encoding: "utf-8",
        digest: createHash("sha256").update(entrySource).digest("hex"),
      },
    }),
  );
  await installPluginFile(page, {
    filePath,
    pluginName: "Second mapper",
    executionMode: "same-process",
  });
  await adjustControl(page);
  // Sheet 1：切到 ON。
  await container.getByRole("combobox").click();
  await page
    .locator(".ant-select-item-option-content")
    .filter({ hasText: "Address Adjust" })
    .click();
  await expect(container.locator(".ant-select-content")).toHaveText(
    "Address Adjust",
  );
  await waitForAutosave(page);

  // 新建 Sheet 2：默认 OFF（每表独立）。
  await page
    .getByRole("button", { name: "New Table", exact: true })
    .first()
    .evaluate((el) => (el as HTMLElement).click());
  // 新建表是最后一次数据变更：紧跟其后等待自动保存。之后的面板展开等点击不是数据变更，不能作为等待基准。
  await waitForAutosave(page);
  await expect(
    page.locator(".register-table-tabs .ant-tabs-tab-active"),
  ).toContainText("Sheet 2");
  const container2 = await adjustControl(page);
  await expect(container2.locator(".ant-select-content")).toHaveText("OFF");

  await container2.getByRole("combobox").click();
  await page.getByText("Offset mapping", { exact: true }).last().click();
  await expect(container2.locator(".ant-select-content")).toHaveText(
    "Offset mapping",
  );
  await expect(
    container2.getByRole("spinbutton", { name: "offset" }),
  ).toHaveValue("2");
  await waitForAutosave(page);

  // 切回第一张表，仍使用它自己的变换。
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1" }).click();
  await expect(
    (await adjustControl(page)).locator(".ant-select-content"),
  ).toHaveText("Address Adjust");

  // 刷新后两张表恢复各自的变换。
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(
    (await adjustControl(page)).locator(".ant-select-content"),
  ).toHaveText("Address Adjust");
  await page.getByRole("tab", { name: "HOLDING REGISTERS Sheet 2" }).click();
  await expect(
    (await adjustControl(page)).locator(".ant-select-content"),
  ).toHaveText("Offset mapping");
});
