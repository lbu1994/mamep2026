import { resolve } from "node:path";
import { expect, test, waitForModalSettled, type Page } from "../helpers/test";
import { installPluginFile } from "../helpers/manual-plugins";
test.use({ locale: "en-US" });
const url =
  "http://localhost:" +
  (process.env.MAMEP_E2E_PORT ?? 5173) +
  "/?mockTransport=1";
async function command(page: Page, name: string) {
  await page.getByRole("button", { name: "Table", exact: true }).hover();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
function row(page: Page) {
  return page
    .locator(".ant-tabs-content-active .ant-table-tbody [data-row-key]")
    .first();
}
async function address(page: Page, value: string) {
  const input = row(page).locator('[data-register-cell="address"]');
  await input.click();
  await input.fill(value);
  await input.press("Enter");
}
test.beforeEach(async ({ page }) => {
  await page.goto(url);
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await installPluginFile(page, {
    filePath: resolve(
      import.meta.dirname,
      "../../../../docs/ref/device-examples/motor-monitor.device.json",
    ),
    pluginName: "电机监测仪",
  });
  await page.getByRole("button", { name: "Table", exact: true }).hover();
  await page.getByRole("menuitem", { name: /Select device/ }).hover();
  await page
    .getByRole("menuitem", { name: "Motor monitor · 1.2.0", exact: true })
    .click();
  const preview = page.locator(".device-preview");
  await waitForModalSettled(preview);
  await preview
    .getByRole("button", { name: "Link device", exact: true })
    .click();
  await expect(preview).toBeHidden();
});
test("The linked device appears left of the address and the menu keeps its action label", async ({
  page,
}) => {
  const heading = page.locator(".table-heading:visible");
  const device = heading.getByText("Motor monitor", { exact: true });
  const label = heading.getByText("Slave Address:", { exact: true });
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(device).toBeVisible();
    const nameBox = await device.boundingBox();
    const addressBox = await label.boundingBox();
    if (!nameBox || !addressBox) throw Error("Missing device or address label");
    expect(nameBox.x + nameBox.width).toBeLessThan(addressBox.x);
    const nameCenter = nameBox.y + nameBox.height / 2;
    const addressCenter = addressBox.y + addressBox.height / 2;
    expect(Math.abs(nameCenter - addressCenter)).toBeLessThanOrEqual(1);
  }
  await page.getByRole("button", { name: "Table", exact: true }).hover();
  const picker = page.getByRole("menuitem", { name: /Select device/ });
  await expect(picker).toHaveText("Select device");
  await picker.hover();
  await page.getByRole("menuitem", { name: "Unlink device", exact: true }).click();
  await expect(device).toHaveCount(0);
  await expect(label).toBeVisible();
});
test("Browser resizes from the left edge, reviews hidden items and locates the new row", async ({
  page,
}) => {
  await command(page, "Register Browser");
  const panel = page.locator(".device-browser");
  const grip = page.getByRole("separator", { name: "Resize register browser" });
  await expect(grip).toBeVisible();
  const bounds = await grip.boundingBox();
  if (!bounds) throw Error("Missing browser separator");
  const width = () => panel.evaluate((el) => el.clientWidth);
  const original = await width();
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(bounds.x - 85, bounds.y + 40, { steps: 10 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(original + 50);
  await grip.dblclick();
  await expect.poll(width).toBe(original);
  await grip.press("ArrowLeft");
  await expect.poll(width).toBe(original + 16);
  await panel
    .getByRole("checkbox", { name: /^Rated Current/ })
    .first()
    .check();
  await panel.getByRole("searchbox").fill("Power");
  await panel.getByText("Selected 1", { exact: true }).click();
  await expect(
    panel.getByRole("checkbox", { name: /^Rated Current/ }),
  ).toHaveCount(1);
  await panel
    .getByRole("button", { name: "Add 1 register", exact: true })
    .click();
  await page.getByRole("button", { name: "Locate", exact: true }).click();
  await expect(
    page
      .locator('.ant-tabs-content-active [data-column-key="name"]')
      .filter({ hasText: "Rated Current" }),
  ).toBeInViewport();
});
test("Custom preview counts only applied fields and keeps a personal name", async ({
  page,
}) => {
  await address(page, "1000");
  const name = row(page).locator('[data-register-cell="name"]');
  await name.click();
  await name.fill("Local");
  await name.press("Enter");
  await command(page, "Match All Registers");
  const modal = page.locator(".device-preview");
  await waitForModalSettled(modal);
  await modal.getByText("Custom fields", { exact: true }).click();
  await expect(
    modal.getByRole("button", { name: "Apply 0 changes" }),
  ).toBeVisible();
  const pick = modal.getByRole("checkbox", { name: "1000 Name", exact: true });
  await pick.check();
  await expect(
    modal.getByRole("button", { name: "Apply 1 change" }),
  ).toBeVisible();
  await pick.uncheck();
  await modal.getByRole("checkbox", { name: "1000 Unit", exact: true }).check();
  await modal.getByRole("button", { name: "Apply 0 changes" }).click();
  await expect(modal).toBeHidden();
  await expect(name).toHaveText("Local");
});
test("Switching an annotated word to HEX hides bits without deleting their labels", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1400 });
  await address(page, "1003");
  await row(page).getByRole("button", { name: "Expand row" }).click();
  const child = page
    .locator('.ant-tabs-content-active [data-row-key$=":c0"]')
    .first();
  for (const type of ["HEX", "Binary"]) {
    await child.locator('[data-register-cell="type"]').click();
    await page
      .locator(".ant-select-dropdown:visible")
      .getByText(type, { exact: true })
      .click();
    await expect(child.getByRole("button", { name: "Expand row" })).toHaveCount(
      type === "Binary" ? 1 : 0,
    );
  }
  await child.getByRole("button", { name: "Expand row" }).click();
  await expect(
    page
      .locator('.ant-tabs-content-active [data-column-key="name"]')
      .filter({ hasText: "Running" }),
  ).toHaveCount(1);
});
test("Data shows references and register details return to the same table", async ({
  page,
}) => {
  await address(page, "1000");
  const input = row(page).locator('[data-register-cell="data"]');
  await input.click();
  await expect(page.locator(".device-reference")).toContainText("Min: 0.5 A");
  await input.press("Escape");
  await row(page).getByRole("button", { name: "Register details" }).click();
  await page.getByRole("button", { name: "Open full definition" }).click();
  await expect(page.locator(".device-definition[open]")).toContainText(
    "Rated Current",
  );
  await page.getByRole("button", { name: "Back to table" }).click();
  await expect(row(page)).toContainText("Rated Current");
});
