import { expect, test, type Page } from "@playwright/test";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

test("empty sheet shows a guided empty state with an Add Row CTA", async ({
  page,
}) => {
  await openApp(page);
  // 默认表现在自带 defaultRowCount 行；先全选删除制造空表，再验证空态引导。
  await page
    .locator(".ant-table-thead .ant-table-selection-column .ant-checkbox-input")
    .click();
  await page.keyboard.press("Delete");
  await expect(page.locator(".ant-empty")).toBeVisible();
  await expect(page.locator(".ant-empty")).toContainText(
    "Add rows to start reading device data.",
  );
  // 空表时页面只有唯一一个 "Add Row"（空状态 CTA），点击后出现寄存器输入。
  await page
    .getByRole("button", { name: "Add Row" })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page.locator('[data-register-cell="address"]').first(),
  ).toBeVisible();
});

test("隐藏底栏释放整个面板和拖动区，悬浮按钮恢复笔记、焦点和高度", async ({
  page,
}) => {
  await openApp(page);
  const panel = page.locator(".bottom-panel");
  const launcher = page.getByRole("button", { name: "Expand panel" });
  const table = page.locator(".register-table-wrap");
  const height = () => table.evaluate((el) => el.clientHeight);
  await expect(panel).toHaveCSS("height", "104px");
  await expect(launcher).toBeHidden();
  const initialHeight = await height();
  await panel.getByRole("tab", { name: "Notes" }).click();
  await panel.getByRole("textbox").fill("panel draft");
  await page.getByRole("button", { name: "Hide panel" }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator(".bottom-panel__resize")).toBeHidden();
  await expect(page.getByRole("tab", { name: "Notes" })).toHaveCount(0);
  await expect.poll(height).toBe(initialHeight + 124);
  await expect(launcher).toBeFocused();
  await expect(launcher).toHaveCSS("width", "44px");
  await expect(launcher).toHaveCSS("height", "44px");
  await launcher.press("Enter");
  await expect(launcher).toBeHidden();
  await expect(panel.getByRole("tab", { name: "Notes" })).toBeFocused();
  await expect(panel.getByRole("textbox")).toHaveValue("panel draft");
  await expect(panel).toHaveCSS("height", "104px");
  await page.getByRole("button", { name: "Hide panel" }).click();
  await page.keyboard.press("Control+Alt+l");
  await expect(panel.getByRole("tab", { name: "Comm Log", selected: true })).toBeVisible();
  await expect(launcher).toBeHidden();
});

test("桌面与窄屏按视口切换侧栏和真实行高", async ({ page }) => {
  await openApp(page);
  const activeTab = page.locator(".workspace-tabs > .ant-tabs-nav").getByRole("tab", { selected: true });
  const row = page.locator(".register-table-tabs .ant-table-row").first();
  for (const [width, rowHeight, sidebar] of [
    [390, 44, 0],
    [1023, 44, 0],
    [1024, 39, 232],
    [1280, 39, 232],
    [1600, 45, 256],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await expect(activeTab).toHaveAccessibleName("HOLDING REGISTERS 1");
    await expect(row).toHaveCSS("height", rowHeight + "px");
    const navigation = page.locator(".sheet-sidebar.ant-layout-sider");
    if (sidebar === 0) {
      await expect(navigation).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Open table list" }),
      ).toBeVisible();
    } else {
      await expect(navigation).toHaveCSS("width", sidebar + "px");
      expect((await navigation.boundingBox())?.y).toBe(0);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
});
