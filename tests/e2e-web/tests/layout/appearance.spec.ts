import { expect, test } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

test.use({ locale: "en-US", colorScheme: "light" });

test("text size, row height and theme survive workspace restore", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", { timeout: 15000 });
  const row = page.locator(".ant-table-row").first();
  const data = row.locator('[data-register-cell="data"]');
  const header = page.locator(".ant-table-thead th").first();
  await expect(header).toHaveCSS("background-color", "rgb(213, 223, 233)");
  await expect(row.locator(".ant-table-cell").first()).toHaveCSS("background-color", "rgb(243, 246, 249)");
  await expect(data).toHaveCSS("font-size", "15px");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const modal = page.locator(".settings-modal");
  for (const [label, size, height] of [
    ["Compact", 13, 39], ["Standard", 14, 39], ["Large", 16, 45],
  ] as const) {
    await modal.getByText(label, { exact: true }).click();
    await expect(header).toHaveCSS("font-size", (size - 1) + "px");
    await expect(row.locator('[data-register-cell="name"]')).toHaveCSS("font-size", size + "px");
    await expect(data).toHaveCSS("font-size", (size + 1) + "px");
    await expect(row).toHaveCSS("height", height + "px");
  }
  await modal.getByText("Dark", { exact: true }).click();
  await expect(header).toHaveCSS("background-color", "rgb(48, 62, 77)");
  await waitForAutosave(page);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("mamep:preferences")))
    .toContain('"textSize":"large"');
  // Force the workspace to supply the size independently of the startup cache.
  await page.evaluate(() => localStorage.removeItem("mamep:preferences"));
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", { timeout: 15000 });
  await expect(data).toHaveCSS("font-size", "17px");
  await expect(row).toHaveCSS("height", "45px");
  await expect(header).toHaveCSS("background-color", "rgb(48, 62, 77)");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row).toHaveCSS("height", "44px");
  await expect.poll(() => page.getByRole("searchbox").evaluate((el) => el.clientWidth))
    .toBeGreaterThan(220);
  await expect(data).toHaveCSS("font-size", "17px");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const modes = modal.locator(".settings-appearance .ant-segmented").first();
  await expect(modes.locator(".ant-segmented-item-label")).toHaveText(["Auto", "Light", "Dark"]);
  expect(await modes.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const labels = modal.locator(".settings-field--size .ant-segmented-item-label");
  await expect(labels).toHaveCount(3);
  expect(await labels.evaluateAll((items) => items.every((el) => el.scrollWidth <= el.clientWidth))).toBe(true);
});
