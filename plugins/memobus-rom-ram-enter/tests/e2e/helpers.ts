import { expect, type Page } from "@playwright/test";
import path from "node:path";

const pluginRoot = path.resolve(import.meta.dirname, "../..");

export const enterPluginArtifact = path.join(
  pluginRoot,
  "release",
  "memobus_rom_ram_enter.json",
);
export const yaskawaPluginArtifact = path.resolve(
  pluginRoot,
  "../yaskawa-memobus-non-contiguous-rw/release/yaskawa-memobus-non-contiguous-rw.json",
);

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

/** 通过设置页安装本地插件包，same-process 插件需要显式授权。 */
export async function installPlugin(
  page: Page,
  options: {
    filePath: string;
    pluginName: string;
    sameProcess?: boolean;
  },
): Promise<void> {
  const section = await openPluginsSection(page);
  await section.getByRole("button", { name: "Install Plugin" }).click();
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await input.setInputFiles(options.filePath);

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
