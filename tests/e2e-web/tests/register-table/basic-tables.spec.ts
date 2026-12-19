import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
/** Browser checks for core table creation, column visibility and RTU communication logs. */
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

/** 通过侧边栏分组「+」按钮新建基础表（aria-label = 组标题）。 */
async function addBasicSheet(page: Page, groupTitle: string): Promise<void> {
  await page
    .getByRole("button", { name: groupTitle, exact: true })
    .first()
    .evaluate((el) => (el as HTMLElement).click());
}

function parentRow(page: Page, index: number) {
  return page
    .locator(".register-table-tabs")
    .getByRole("tabpanel")
    .locator("[data-row-key]")
    .nth(index);
}

test("侧边栏显示基础表分组并可新建线圈表", async ({ page }) => {
  await openApp(page);
  await groupTablesByType(page);
  const sider = page.locator(".ant-layout-sider");
  await expect(sider.getByRole("button", { name: "COILS (R/W)", exact: true })).toBeVisible();
  await expect(sider.getByRole("button", { name: "DISCRETE INPUTS (R)", exact: true })).toBeVisible();
  await expect(sider.getByRole("button", { name: "INPUT REGISTERS (R)", exact: true })).toBeVisible();

  await addBasicSheet(page, "COILS (R/W)");
  // Core bit tables hide Type and Scale, as specified by the shared UI design.
  const first = parentRow(page, 0);
  await expect(first.locator('[data-register-cell="address"]')).toBeVisible();
  const table = page.locator(".register-table-tabs").getByRole("tabpanel");
  await expect(
    table.getByRole("columnheader", { name: "Type", exact: true }),
  ).toHaveCount(0);
  await expect(
    table.getByRole("columnheader", { name: "Scale", exact: true }),
  ).toHaveCount(0);
});

test("core table switches produce visible RTU request and response logs", async ({
  page,
}) => {
  await openApp(page);
  await groupTablesByType(page);
  await page.getByRole("tab", { name: "Comm Log", exact: true }).click();
  for (const [group, fc] of [
    ["COILS (R/W)", "01"],
    ["DISCRETE INPUTS (R)", "02"],
    ["INPUT REGISTERS (R)", "04"],
  ] as const) {
    await addBasicSheet(page, group);
    const table = page.locator(".register-table-tabs").getByRole("tabpanel");
    const address = table.locator(
      '[data-register-cell="address"][aria-label*=", row 1, "]',
    );
    await address.click();
    await address.fill("1");
    await address.press("Enter");
    await page
      .locator(".bottom-panel:visible")
      .getByRole("button", { name: /Clear$/ })
      .click();
    await table.getByRole("button", { name: /^Read row 1\b/ }).click();
    const rows = page.locator(".comm-log .log-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("TX");
    await expect(rows.nth(1)).toContainText("RX");
    await expect(rows.nth(0)).toContainText(`01 ${fc} 00 01 00 01`);
    await expect(rows.nth(1)).toContainText(`01 ${fc}`);
    if (fc === "01") {
      const data = table.locator(
        '[data-register-cell="data"][aria-label*=", row 1, "]',
      );
      await data.click();
      await data.fill("1");
      await data.press("Enter");
      await page
        .locator(".bottom-panel:visible")
        .getByRole("button", { name: /Clear$/ })
        .click();
      await table.getByRole("button", { name: /^Write row 1\b/ }).click();
      await expect(rows.nth(0)).toContainText("01 0F 00 01 00 01 01 01");
      await expect(rows.nth(1)).toContainText("01 0F 00 01 00 01");
    }
  }
});
