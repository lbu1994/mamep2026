/** Browser smoke for core table groups, creation and BOOL/Scale controls.
 * Protocol and read/write cases live in basic-table-flows.test.ts. */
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
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .nth(index);
}

test("侧边栏显示基础表分组并可新建线圈表", async ({ page }) => {
  await openApp(page);
  const sider = page.locator(".ant-layout-sider");
  await expect(sider).toContainText("COILS (R/W)");
  await expect(sider).toContainText("DISCRETE INPUTS (R)");
  await expect(sider).toContainText("INPUT REGISTERS (R)");

  await addBasicSheet(page, "COILS (R/W)");
  // 新建线圈表成为活动表；其行默认 Type=BOOL（antd Select 标签渲染在 selection-item，非 combobox 输入框）。
  const first = parentRow(page, 0);
  await expect(first.locator('[data-register-cell="type"]')).toBeVisible();
  await expect(first).toContainText("Bool");
  await expect(first.getByLabel("Scale")).toBeDisabled();
});
