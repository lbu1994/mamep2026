import { waitForModalSettled } from "@mamep2026/e2e-fixtures/modal";
import { expect, type Frame, type Page } from "@playwright/test";
import path from "node:path";
export type ToolPage = Page | Frame;
export function calculatorView(page: ToolPage) {
  return page.frameLocator(
    'iframe[title="CRC Calculator"],iframe[title="CRC 计算器"]',
  );
}
export const artifact = path.resolve(
  import.meta.dirname,
  "../../release/crc-calculator.json",
);

export async function waitForBrowserSave(page: ToolPage): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string>((resolve, reject) => {
            const request = indexedDB.open("mamep2026", 1);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const database = request.result;
              const read = database
                .transaction("kv")
                .objectStore("kv")
                .get("workspace");
              read.onsuccess = () => {
                database.close();
                resolve(JSON.stringify(read.result));
              };
              read.onerror = () => {
                database.close();
                reject(read.error);
              };
            };
          }),
      ),
    )
    .toContain("31 32 33 34 35 36 37 38 39");
}

export async function openSettings(page: ToolPage): Promise<void> {
  const modal = page.locator(".settings-modal");
  if (!(await modal.isVisible())) {
    const settings = page.getByRole("button", { name: /^(Settings|设置)$/ });
    if (!(await settings.isVisible())) {
      await page.getByRole("button", { name: /^(More|更多)$/ }).click();
    }
    await settings.click();
  }
  await waitForModalSettled(modal);
}
export async function closeSettings(page: ToolPage): Promise<void> {
  await page.locator(".settings-modal .ant-modal-close").click();
  await expect(
    page.locator(".settings-modal:visible"),
  ).toBeHidden();
}
export async function install(page: ToolPage, native = false): Promise<void> {
  await openSettings(page);
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: /^(Plugins|插件)$/ })
    .click();
  if (native)
    await page
      .getByTestId("plugin-manager")
      .getByRole("button", { name: /Install Plugin|安装插件/ })
      .click();
  else
    await page
      .locator('input[data-testid="plugin-manifest-file-input"]')
      .setInputFiles(artifact);
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: /Install this plugin\?|安装此插件？/ });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: /Install|安\s*装/ }).click();
  // The host stores the package and starts the page only after an explicit open.
  await expect(confirm).toBeHidden({ timeout: 20_000 });
  await closeSettings(page);
}
export async function openCalculator(page: ToolPage): Promise<void> {
  const entry = page
    .locator(".sheet-sidebar__tools:visible")
    .getByRole("menuitem", { name: /^(CRC Calculator|CRC 计算器)$/ });
  const mobile = page.getByRole("button", { name: /^(Open table list|打开表列表)$/ });
  await expect(entry.or(mobile)).toBeVisible({ timeout: 30000 });
  if (await mobile.isVisible()) await mobile.click();
  await entry.click();
  await expect(page.getByRole("tab", { name: /^(CRC Calculator|CRC 计算器)$/ })).toHaveCount(
    1,
  );
  await expect(
    calculatorView(page).getByRole("region", {
      name: /^(CRC Calculator|CRC 计算器)$/,
      exact: true,
    }),
  ).toBeVisible();
}
export async function checkCalculation(page: ToolPage): Promise<void> {
  await openCalculator(page);
  await calculatorView(page)
    .getByLabel(/^(Input data|输入数据)$/, { exact: true })
    .fill("31 32 33 34 35 36 37 38 39");
  await calculatorView(page)
    .getByRole("button", { name: /^(Calculate|计算)$/, exact: true })
    .click();
  await expect(
    calculatorView(page).getByLabel("HEX", { exact: true }),
  ).toHaveValue("4B37");
  await expect(
    calculatorView(page).getByLabel("BIN", { exact: true }),
  ).toHaveValue("0100101100110111");
  await expect(
    calculatorView(page).getByLabel(/^(Base64 \(big-endian bytes\)|Base64（大端字节）)$/, {
      exact: true,
    }),
  ).toHaveValue("Szc=");
}
