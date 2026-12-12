import { expect, type Page } from "@playwright/test";
import path from "node:path";

const pluginRoot = path.resolve(import.meta.dirname, "../..");

export const enterPluginArtifact = path.join(
  pluginRoot,
  "release",
  "memobus_rom_ram_enter.json",
);

/** 纯清单夹具插件：只提供插件表类型，用于验证 Enter 动作适用于插件表。 */
export const vendorTablePluginId = "e2e-vendor-table";
export const vendorTablePluginName = "E2E Vendor Table";
export const vendorTableTitle = "E2E vendor registers";
export const vendorTablePluginPackage = JSON.stringify({
  format: "mamep-plugin",
  schemaVersion: 0,
  manifest: {
    id: vendorTablePluginId,
    name: vendorTablePluginName,
    version: "1.0.0",
    apiVersion: "0.0",
    description: "Manifest-only table type fixture for Enter action E2E tests.",
    platform: { web: true, node: true },
    requiredCapabilities: [],
    permissions: [],
    translations: {
      "en-US": { tableTitle: vendorTableTitle },
    },
    contributes: {
      protocolExtension: {
        framing: "modbus-pdu",
        protocolId: vendorTablePluginId,
        titleKey: `plugin-${vendorTablePluginId}:tableTitle`,
      },
      tableType: {
        id: "holding-register",
        protocolId: vendorTablePluginId,
        titleKey: `plugin-${vendorTablePluginId}:tableTitle`,
      },
    },
  },
});

/** 打开 设置 → Plugins 页签。 */
export async function openPluginsSection(page: Page) {
  if ((await page.locator(".settings-modal:visible").count()) === 0) {
    await page
      .getByRole("button", { name: "Settings", exact: true })
      .evaluate((element) => (element as HTMLElement).click());
    await page.waitForSelector(".settings-modal:visible", { timeout: 15_000 });
  }
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: "Plugins" })
    .click();
  const section = page.getByTestId("plugin-manager");
  await expect(section).toBeVisible();
  return section;
}

/** 关闭设置；等待离场动画结束后再继续。 */
export async function closeSettings(page: Page): Promise<void> {
  await page
    .locator(".settings-modal .ant-modal-close")
    .first()
    .evaluate((element) => (element as HTMLElement).click());
  await expect(page.locator(".settings-modal")).toBeHidden();
}

/** 通过设置页安装本地插件包或内联清单，same-process 插件需要显式授权。 */
export async function installPlugin(
  page: Page,
  options: {
    filePath?: string;
    source?: { name: string; mimeType: string; buffer: Buffer };
    pluginName: string;
    sameProcess?: boolean;
  },
): Promise<void> {
  const file = options.source ?? options.filePath;
  if (file === undefined) throw new Error("插件文件来源不能为空");
  const section = await openPluginsSection(page);
  await section.getByRole("button", { name: "Install Plugin" }).click();
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await input.setInputFiles(file);

  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(confirm).toBeVisible();
  await confirm
    .getByRole("button", {
      name: options.sameProcess
        ? "Authorize same-process execution and install"
        : "Install",
      exact: true,
    })
    .click();
  await expect(confirm).toBeHidden({ timeout: 20_000 });
  await expect(section).toContainText(options.pluginName);
  await closeSettings(page);
}

/** 读取浏览器端插件存储，用于确认安装/卸载确实落盘。 */
export async function readPluginStore(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<unknown>((resolve, reject) => {
        const request = indexedDB.open("mamep2026", 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const read = database
            .transaction("kv")
            .objectStore("kv")
            .get("plugins-v0");
          read.onsuccess = () => {
            database.close();
            resolve(read.result);
          };
          read.onerror = () => {
            database.close();
            reject(read.error);
          };
        };
      }),
  );
}
