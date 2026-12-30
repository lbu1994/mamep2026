import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;
const DESKTOP_WIDTHS = [1024, 1280, 1366, 1440];

test.describe("触屏设备外接鼠标", () => {
  test.use({ hasTouch: true });

  test("只移动鼠标即可在表格和通信菜单之间切换", async ({ page }) => {
    await openApp(page);
    const toolbar = page.locator(".register-table__summary:visible");
    for (const name of ["Table", "Comm"]) {
      const trigger = toolbar.getByRole("button", { name, exact: true });
      await trigger.hover();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("menu", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("menu", { name: "Table", exact: true })).toBeHidden();
  });
});

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(
    page.locator(".connection-cluster__button[data-conn-state='connected']"),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
}

for (const width of DESKTOP_WIDTHS) {
  test(`${width}px 首层工具栏不横向溢出且只保留常用操作`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);

    const toolbar = page.locator(".table-toolbar").first();
    await expect(toolbar.getByRole("button", { name: "Add Row" })).toHaveCount(0);
    for (const name of [
      "Table",
      "Comm",
    ]) {
      const button = toolbar.getByRole("button", {name});
      await expect(button).toBeVisible();
      const centers = await button.evaluate(el => Array.from(el.children, child => {
        const rect = child.getBoundingClientRect();
        return rect.y + rect.height / 2;
      }));
      expect(centers).toHaveLength(3);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
    }
    await expect(
      toolbar.locator(
        ".table-toolbar__radix, .table-toolbar__history, .table-toolbar__verify, .table-toolbar__adjust, .table-toolbar__plugins",
      ),
    ).toHaveCount(0);

    await expect(toolbar.getByRole("combobox", { name: "Slave Address" })).toBeVisible();

    const toolbarSize = await toolbar.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(toolbarSize.scrollWidth).toBeLessThanOrEqual(
      toolbarSize.clientWidth + 1,
    );

    const summary = page.locator(
      ".register-table-tabs .ant-tabs-content-active .register-table__summary",
    );
    await expect(summary).toContainText("rows");
    const summaryBox = await summary.boundingBox();
    const headerBox = await page
      .locator(".register-table-tabs .ant-tabs-content-active .ant-table-thead")
      .first()
      .boundingBox();
    expect(summaryBox).not.toBeNull();
    expect(headerBox).not.toBeNull();
    expect(summaryBox!.y + summaryBox!.height).toBeLessThanOrEqual(
      headerBox!.y + 1,
    );
  });
}

test("表格菜单可用键盘进入地址子菜单、查看当前进制并返回触发器", async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await openApp(page);

  const trigger = page.getByRole("button", { name: "Table", exact: true }).first();
  await trigger.focus();
  await page.keyboard.press("Enter");

  const menu = page.getByRole("menu", { name: "Table", exact: true });
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await expect(menu.getByRole("menuitem", { name: /Undo/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Redo/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Auto-fit Columns/i })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Write Verification/ })).toBeVisible();

  const address = menu.getByRole("menuitem", { name: /Address/ }).first();
  // Undo/Redo 禁用，Home 落到首个可用项（导入）；逐项下移直到地址子菜单。
  await page.keyboard.press("Home");
  for (let step = 0; step < 20; step += 1) {
    if (await address.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("ArrowDown");
  }
  await expect(address).toBeFocused();
  await expect(menu).toHaveCSS("border-radius", "16px");
  await expect(address).toHaveCSS("min-height", "34px");
  await expect(address).toHaveCSS("border-radius", "11px");
  await menu.screenshot({ path: info.outputPath("commands.png"), animations: "disabled" });
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitemradio", { checked: true })).toHaveCSS("font-weight", "600");
  await expect(page.getByRole("menuitemradio", { checked: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(address).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
});

test("页签右键菜单与地址选择器使用默认菜单样式，地址能滚到末项", async ({ page }, info) => {
  await openApp(page);
  await page.locator(".workspace-tabs .ant-tabs-tab").first().click({ button: "right" });
  const commands = page.locator(".ant-dropdown-menu:visible");
  await expect(commands).toHaveCSS("border-radius", "16px");
  await expect(commands.getByRole("menuitem", { name: "Rename" })).toHaveCSS("min-height", "34px");
  await commands.screenshot({ path: info.outputPath("context.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  const input = page.getByRole("combobox", { name: "Slave Address", exact: true });
  await input.click();
  const menu = page.locator(".ant-select-dropdown:visible");
  await expect(menu).toHaveCSS("border-radius", "16px");
  await expect(menu.locator(".ant-select-item-option-selected")).toHaveCSS("height", "34px");
  await menu.locator(".ant-select-dropdown-list-holder").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const last = menu.getByText("255", { exact: true });
  await expect(last).toBeInViewport();
  await expect.poll(() => last.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await last.click();
  await expect(page.locator(".table-toolbar__address-select")).toContainText("255");
});
