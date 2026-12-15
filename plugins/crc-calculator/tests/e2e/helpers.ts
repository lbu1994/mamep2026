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
  if (await page.locator(".settings-modal:visible").count()) return;
  if (
    !(await page
      .getByRole("button", { name: "Settings", exact: true })
      .isVisible())
  )
    await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.locator(".settings-modal:visible")).toBeVisible();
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
    .getByRole("tab", { name: "Plugins" })
    .click();
  if (native)
    await page
      .getByTestId("plugin-manager")
      .getByRole("button", { name: "Install Plugin" })
      .click();
  else
    await page
      .locator('input[data-testid="plugin-manifest-file-input"]')
      .setInputFiles(artifact);
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Install", exact: true }).click();
  // The host stores the package and starts the page only after an explicit open.
  await expect(confirm).toBeHidden({ timeout: 20_000 });
  await closeSettings(page);
}
export async function openCalculator(page: ToolPage): Promise<void> {
  const entry = page
    .locator(".sheet-sidebar__tools:visible")
    .getByRole("menuitem", { name: "CRC Calculator" });
  const mobile = page.getByRole("button", { name: "Open table list" });
  await expect(entry.or(mobile)).toBeVisible({ timeout: 30000 });
  if (await mobile.isVisible()) await mobile.click();
  await entry.click();
  await expect(page.getByRole("tab", { name: "CRC Calculator" })).toHaveCount(
    1,
  );
  await expect(
    calculatorView(page).getByRole("region", {
      name: "CRC Calculator",
      exact: true,
    }),
  ).toBeVisible();
}
export async function checkCalculation(page: ToolPage): Promise<void> {
  await openCalculator(page);
  await calculatorView(page)
    .getByLabel("Input data", { exact: true })
    .fill("31 32 33 34 35 36 37 38 39");
  await calculatorView(page)
    .getByRole("button", { name: "Calculate", exact: true })
    .click();
  await expect(
    calculatorView(page).getByLabel("HEX", { exact: true }),
  ).toHaveValue("4B37");
  await expect(
    calculatorView(page).getByLabel("BIN", { exact: true }),
  ).toHaveValue("0100101100110111");
  await expect(
    calculatorView(page).getByLabel("Base64 (big-endian bytes)", {
      exact: true,
    }),
  ).toHaveValue("Szc=");
}
