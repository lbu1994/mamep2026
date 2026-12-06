import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

test("abbreviated sidebar group title exposes its full name on hover", async ({
  page,
}) => {
  await openApp(page);

  await groupTablesByType(page);
  const groupTitle = page.locator(".sheet-sidebar__group-title").first();
  const fullName = await groupTitle.getAttribute("aria-label");
  expect(fullName).toBe("HOLDING REGISTERS (R/W)");
  await expect(groupTitle).toHaveAccessibleName(fullName ?? "");
  const handle = page.locator(".sidebar-panel__resize");
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error("Missing sidebar resize handle");
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 100, bounds.y + bounds.height / 2);
  await page.mouse.up();
  await expect(groupTitle).toHaveText("Holding registers · R/W");
  expect(await groupTitle.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(
    await groupTitle.evaluate((el) => Math.ceil(2 * parseFloat(getComputedStyle(el).lineHeight))),
  );

  await groupTitle.hover();
  const tooltip = page.locator(".ant-tooltip:visible");
  await expect(tooltip).toContainText(fullName ?? "");
});

test("abbreviated sidebar group title exposes its full name on keyboard focus", async ({
  page,
}) => {
  await openApp(page);

  await groupTablesByType(page);
  const groupTitle = page.locator(".sheet-sidebar__group-title").first();
  const fullName = await groupTitle.getAttribute("aria-label");
  expect(fullName).toBe("HOLDING REGISTERS (R/W)");
  await groupTitle.focus();
  await expect(groupTitle).toBeFocused();
  const tooltip = page.locator(".ant-tooltip:visible");
  await expect(tooltip).toContainText(fullName ?? "");
});
