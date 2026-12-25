import { expect, test, type Page } from "@playwright/test";
import { waitForModalSettled } from "@mamep2026/e2e-fixtures/modal";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  return errors;
}

test("设置可从快捷键与齿轮打开，桌面居中，移动端全屏", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await openApp(page);
  const modal = page.getByRole("dialog", { name: "Settings", exact: true });
  await page.keyboard.press("Control+,");
  await waitForModalSettled(modal);
  await expect(modal.getByRole("tab", { name: "Appearance" })).toBeVisible();
  await expect(modal.getByRole("tab", { name: "Plugins" })).toBeVisible();
  await expect(modal.getByRole("tab", { name: "Help" })).toBeVisible();
  await expect(modal.getByLabel("Accent color")).toBeVisible();
  await modal.getByRole("tab", { name: "Workspace", exact: true }).click();
  await expect(modal.getByRole("button", { name: "Reset Workspace" })).toBeVisible();
  await expect(modal.getByRole("button", { name: "Export Workspace" })).toBeVisible();
  await expect(modal).toHaveCSS("width", "560px");
  await expect.poll(async () => (await modal.boundingBox())?.x).toBe(360);

  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await waitForModalSettled(modal);
  await page.mouse.click(10, 10);
  await expect(modal).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect.poll(() => modal.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  await waitForModalSettled(modal);
  await modal.locator(".ant-modal-close").click();
  await expect(modal).toBeHidden();
  expect(errors).toEqual([]);
});

test("键盘取消工作区重置后焦点依次返回重置按钮与设置入口", async ({ page }) => {
  await openApp(page);
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".settings-modal:visible");
  await waitForModalSettled(drawer);
  const workspaceTab = drawer.getByRole("tab", {
    name: "Workspace",
    exact: true,
  });
  await workspaceTab.click();
  await expect(workspaceTab).toHaveAttribute("aria-selected", "true");
  const reset = drawer.getByRole("button", {
    name: "Reset Workspace",
    exact: true,
  });
  await reset.focus();
  await page.keyboard.press("Enter");
  const confirmation = drawer.locator(".ant-popconfirm");
  await expect(confirmation).toBeVisible();
  await expect(
    confirmation.getByRole("button", { name: "Reset", exact: true }),
  ).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(
    confirmation.getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(reset).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
});
