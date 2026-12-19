import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

async function sidebarBox(page: Page): Promise<{ x: number; width: number }> {
  const box = await page.locator(".ant-layout-sider").boundingBox();
  if (box === null) throw new Error("sidebar not visible");
  return { x: box.x, width: box.width };
}

/** 按住水平分隔条向右拖 offset 像素（展开态）。 */
async function dragSidebarRight(page: Page, offset: number): Promise<void> {
  const dragger = page.locator(".sidebar-panel__resize").first();
  const box = await dragger.boundingBox();
  if (box === null) throw new Error("resize handle missing");
  const startX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  await page.mouse.move(startX, centerY);
  await page.mouse.down();
  await page.mouse.move(startX + offset, centerY, { steps: 10 });
  await page.mouse.up();
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  return errors;
}

test("expanded sidebar can be resized by dragging the splitter", async ({
  page,
}) => {
  const errors = collectConsoleErrors(page);
  await openApp(page);

  const before = await sidebarBox(page);
  await dragSidebarRight(page, 60);

  const after = await sidebarBox(page);
  // 拖向右侧内容区 → 侧边栏变宽。
  expect(after.width).toBeGreaterThan(before.width + 20);
  // 宽度受 min/max 约束：不因拖拽突破边界。
  expect(after.width).toBeGreaterThanOrEqual(120);
  expect(errors).toEqual([]);
});

test("sidebar width persists after reload", async ({ page }) => {
  await openApp(page);

  const before = await sidebarBox(page);
  await dragSidebarRight(page, 60);
  const dragged = await sidebarBox(page);
  expect(dragged.width).toBeGreaterThan(before.width + 20);

  // 等待操作之后的自动保存落盘。
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });

  const restored = await sidebarBox(page);
  expect(Math.abs(restored.width - dragged.width)).toBeLessThanOrEqual(3);
});

test("隐藏侧栏时移除拖动手柄，展开后恢复上次拖动的宽度", async ({ page }) => {
  await openApp(page);
  await dragSidebarRight(page, 60);
  const expanded = await sidebarBox(page);
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  await toggle.click();
  await expect(page.locator(".sheet-sidebar")).toHaveCount(0);
  await expect(page.locator(".sidebar-panel__resize")).toBeHidden();
  await toggle.click();
  expect(Math.abs((await sidebarBox(page)).width - expanded.width)).toBeLessThanOrEqual(1);
});
