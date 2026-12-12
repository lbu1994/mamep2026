import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test, type Page } from "@mamep2026/e2e-web/helpers/test";
import { waitForAutosave } from "@mamep2026/e2e-web/helpers/autosave";
import {
  closeSettings,
  installExecutablePlugin,
  openPluginsSection,
} from "@mamep2026/e2e-web/helpers/manual-plugins";

function storedTable(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ type: string; open: boolean; rows: unknown[] } | undefined>(
        (resolve, reject) => {
          const request = indexedDB.open("mamep2026", 1);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const read = db
              .transaction("kv")
              .objectStore("kv")
              .get("workspace");
            read.onerror = () => {
              db.close();
              reject(read.error);
            };
            read.onsuccess = () => {
              db.close();
              resolve(
                read.result?.sheets.find(
                  (sheet: { type: string }) =>
                    sheet.type === "custom-function-code:holding-register",
                ),
              );
            };
          };
        },
      ),
  );
}

// Protocol, parsing and lifecycle branches belong to the plugin's integration suite.
// Keep the real browser path from the built entry to sidebar and table contributions.
test("installed custom function plugin contributes a table and selectable data type", async ({
  page,
}) => {
  await page.goto("http://localhost:5173/?mockTransport=1");
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await installExecutablePlugin(page, {
    pluginId: "custom-function-code",
    pluginName: "Custom Function Code",
    executionMode: "same-process",
  });
  await groupTablesByType(page);
  await expect(page.locator(".ant-layout-sider")).toContainText(
    "Custom FC 65H/66H (example plugin)",
  );
  await page
    .getByRole("button", {
      name: "Custom FC 65H/66H (example plugin)",
      exact: true,
    })
    .click();
  await expect(
    page.locator(".register-table-tabs .ant-tabs-tab-active"),
  ).toContainText("Custom FC 65H/66H (example plugin) Sheet 1");
  const first = page
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .first();
  await first.locator('[data-register-cell="type"]').click();
  const option = page
    .locator(".ant-select-dropdown:visible")
    .getByText("Scaled (x0.1, example)", { exact: true });
  await expect(option).toBeVisible();
  await option.click();
  await expect(first).toContainText("Scaled (x0.1, example)");
  await waitForAutosave(page);
  const saved = await storedTable(page);
  expect(saved?.open).toBe(true);
  expect(saved?.rows.length).toBeGreaterThan(0);
  const tab = page.getByRole("tab", { name: /Custom FC.*Sheet 1/ });
  const manager = await openPluginsSection(page);
  await manager.getByRole("button", { name: "Uninstall" }).click();
  await page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" })
    .getByRole("button", { name: "Uninstall", exact: true })
    .click();
  await closeSettings(page);
  await expect(tab).toHaveCount(0);
  expect(await storedTable(page)).toEqual(saved);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await expect(tab).toHaveCount(0);
  expect(await storedTable(page)).toEqual(saved);
  await installExecutablePlugin(page, {
    pluginId: "custom-function-code",
    pluginName: "Custom Function Code",
    executionMode: "same-process",
  });
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(first).toContainText("Scaled (x0.1, example)");
});
