/**
 * 插件寄存器手册E2E（mock 传输）：
 * - Help 弹窗渲染 documentation 贡献点（安川 MEMOBUS 手册）
 * - 轻量 markdown 渲染（标题/列表/代码块）
 */
import { expect, test, type Page } from "@playwright/test";
import { installExecutablePlugin } from "@mamep2026/e2e-web/helpers/manual-plugins";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  //安川插件（寄存器手册贡献方）不再随包安装——先手动安装。
  await installExecutablePlugin(page, {
    pluginId: "memobus-reg-non-contiguous-rw",
    pluginName: "Memobus Register Non-contiguous R/W",
    executionMode: "same-process",
  });
}

async function openHelp(page: Page): Promise<void> {
  await page.locator(".mamep-header").getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator(".settings-modal").getByRole("tab", { name: "Help", exact: true }).click();
}

async function openTab(page: Page, name: string): Promise<void> {
  await page
    .locator(".help-modal:visible")
    .getByRole("tab", { name })
    .click();
}

test("Help 页「插件文档」页签渲染安川 MEMOBUS 寄存器手册（documentation 贡献点）", async ({
  page,
}) => {
  await openApp(page);
  await openHelp(page);

  const drawer = page.locator(".help-modal:visible");
  // 抽屉默认「快速上手」页签。
  await expect(drawer).toContainText("Getting Started");
  // 切到「插件文档」页签。
  await openTab(page, "Plugin Documentation");

  await expect(drawer).toContainText("Yaskawa MEMOBUS Register Manual");
  // 手册内容（markdown 渲染）：功能码、帧结构、异常。
  await expect(drawer).toContainText("67H 010DH");
  await expect(drawer).toContainText("67H 010EH");
  await expect(drawer).toContainText("非连续读（数量 1~120）");
  await expect(drawer).toContainText("从站 + 67H + 01H + 0DH");
  // 关闭后重开仍渲染（无 console 错误由全局断言覆盖）。
  await drawer
    .locator(".ant-modal-close")
    .evaluate((el) => (el as HTMLElement).click());
  await page
    .waitForSelector(".help-modal:visible", { state: "hidden" })
    .catch(() => undefined);
  await openHelp(page);
  await openTab(page, "Plugin Documentation");
  await expect(page.locator(".help-modal:visible")).toContainText(
    "Yaskawa MEMOBUS Register Manual",
  );
});
