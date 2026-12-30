import { expect, test } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

for (const mobile of [false, true]) {
  test(`级联类型选择与倍率恢复（移动布局：${mobile}）`, async ({
    page,
  }, info) => {
    const viewport = mobile
      ? { width: 390, height: 844 }
      : { width: 1280, height: 720 };
    await page.setViewportSize(viewport);
    await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`);
    const table = page.locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table",
    );
    await table.waitFor({ state: "visible" });
    const row = table.locator("[data-row-key]").first();
    const cell = row.locator('[data-column-key="type"]');
    const trigger = cell.locator('[data-register-cell="type"]');
    const menu = page.locator(".register-type-menu:visible");
    const option = (name: string) =>
      menu.getByRole("menuitemcheckbox", { name, exact: true });
    await expect(trigger).toContainText("HEX");
    await expect(
      table.getByRole("columnheader", { name: "Scale", exact: true }),
    ).toHaveCount(0);
    const height = await row.evaluate(
      (el) => el.getBoundingClientRect().height,
    );
    await trigger.click();
    await expect(option("HEX")).toHaveAttribute("data-current", "true");
    await expect(menu).toHaveCSS("border-radius", "16px");
    await expect(option("HEX")).toHaveCSS("min-height", mobile ? "44px" : "34px");
    await expect(option("HEX")).toHaveCSS("border-radius", "11px");
    await option("Unsigned Dec.").click();
    await expect(option("Scale ×0.01")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toContainText("HEX");
    await trigger.click();
    await option("Signed Dec.").click();
    await option("Scale ×0.01").click();
    await expect(trigger).toContainText("Signed Dec. ×0.01");
    await waitForAutosave(page);
    await page.reload();
    await table.waitFor({ state: "visible" });
    await expect(trigger).toContainText("Signed Dec. ×0.01");
    await trigger.click();
    await expect(option("Signed Dec.")).toHaveAttribute("data-current", "true");
    await expect(option("Scale ×0.01")).toHaveAttribute("data-current", "true");
    const factor = option("Scale ×0.0001").locator(".ant-cascader-menu-item-content");
    await expect.poll(() => factor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const column = await menu.getByRole("menu").first().boundingBox();
    const control = await trigger.boundingBox();
    const popup = await menu.boundingBox();
    if (!control || !column || !popup) throw new Error("类型菜单缺少布局");
    expect(column.width).toBeCloseTo(control.width, 0);
    expect(popup.x).toBeGreaterThanOrEqual(0);
    expect(popup.x + popup.width).toBeLessThanOrEqual(viewport.width);
    expect(await row.evaluate((el) => el.getBoundingClientRect().height)).toBe(
      height,
    );
    await menu.screenshot({
      path: info.outputPath("type-and-scale.png"),
      animations: "disabled",
    });
    await option("HEX").click();
    await expect(trigger).toContainText("HEX");
    await expect(trigger).not.toContainText("×");
  });
}
