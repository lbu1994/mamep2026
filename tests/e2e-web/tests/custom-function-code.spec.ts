import { expect, test } from "@playwright/test";
import { installExecutablePlugin } from "./helpers/manual-plugins";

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
});
