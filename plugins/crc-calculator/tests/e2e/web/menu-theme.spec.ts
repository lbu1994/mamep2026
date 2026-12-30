import { expect, test, type Locator } from "@playwright/test";
import {
  calculatorView,
  closeSettings,
  install,
  openCalculator,
  openSettings,
} from "../helpers";

async function appearance(menu: Locator, height: number, size: number) {
  const item = menu.locator(".ant-select-item-option-selected");
  await expect(menu).toHaveCSS("border-radius", "16px");
  await expect(menu).toHaveCSS("padding", "5px");
  await expect(item).toHaveCSS("border-radius", "11px");
  await expect(item).toHaveCSS("min-height", height + "px");
  await expect(item).toHaveCSS("font-size", size + "px");
  await expect(item).toHaveCSS("font-weight", "600");
  return item.evaluate((el) => {
    const popup = el.closest(".ant-select-dropdown");
    if (!popup) throw new Error("Missing popup");
    const panel = getComputedStyle(popup);
    const style = getComputedStyle(el);
    const mark = getComputedStyle(el, "::before");
    return {
      surface: panel.backgroundColor,
      border: panel.borderColor,
      shadow: panel.boxShadow,
      text: style.color,
      selected: style.backgroundColor,
      check: mark.borderRightColor,
      mark: mark.content,
      visibility: mark.visibility,
    };
  });
}

test("宿主和已打开的 CRC 算法菜单同步切换主题、字号与布局", async ({
  page,
}, info) => {
  await page.goto(
    `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`,
  );
  await expect(page.locator('[data-startup-hydrated="true"]')).toBeVisible();
  await install(page);
  await openCalculator(page);
  const frame = calculatorView(page);
  const algorithm = frame.getByLabel("Algorithm", { exact: true });
  for (const [mode, label, size, width] of [
    ["Light", "Standard", 14, 1440],
    ["Dark", "Compact", 13, 1100],
    ["Dark", "Large", 16, 390],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    const height = width <= 1023 ? 44 : 34;
    await openSettings(page);
    const settings = page.locator(".settings-modal");
    await settings.getByRole("tab", { name: "Appearance" }).click();
    for (const name of [mode, label]) {
      await settings
        .locator(".ant-segmented-item-label")
        .filter({ hasText: new RegExp("^" + name + "$") })
        .click();
    }
    await page.getByTestId("settings-language-select").click();
    const host = await appearance(
      page.locator(".ant-select-dropdown:visible"),
      height,
      size,
    );
    expect(host.surface).toBe(
      mode === "Light" ? "rgb(255, 255, 255)" : "rgb(37, 43, 52)",
    );
    expect(host.selected).not.toBe(host.surface);
    expect(host.mark).toBe('""');
    expect(host.visibility).toBe("visible");
    expect(host.check).not.toBe("rgba(0, 0, 0, 0)");
    await page.keyboard.press("Escape");
    await closeSettings(page);
    await algorithm.click();
    const popup = frame.locator(".ant-select-dropdown:visible");
    await expect(
      popup.locator(".ant-select-item-option-selected"),
    ).toContainText("CRC-16/MODBUS");
    await popup.screenshot({
      path: info.outputPath("crc-" + width + ".png"),
      animations: "disabled",
    });
    expect(await appearance(popup, height, size)).toEqual(host);
    await algorithm.press("Escape");
    await expect(popup).toBeHidden();
  }
});
