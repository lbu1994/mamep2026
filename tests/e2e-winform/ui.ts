import { expect, type Page } from "@playwright/test";

export function cell(page: Page, column: "name" | "address" | "data", row = 0) {
  return page.locator(`[data-register-cell="${column}"]:visible`).nth(row);
}

export async function edit(
  page: Page,
  column: "name" | "address" | "data",
  value: string,
  row = 0,
) {
  const target = cell(page, column, row);
  for (let attempt = 0; attempt < 2; attempt++) {
    await target.click();
    const editor = page.locator(`input[data-register-cell="${column}"]:visible`);
    await expect(editor).toBeFocused();
    await editor.fill(value);
    await expect(editor).toHaveValue(value);
    await editor.press("Enter");
    // WebView2 occasionally delivers Enter without the Ant Input press handler;
    // Tab also exercises the component's blur-commit path and is idempotent when
    // Enter already closed the editor.
    await editor.press("Tab").catch(() => undefined);
    await editor
      .evaluate((element) => (element as HTMLInputElement).blur())
      .catch(() => undefined);
    try {
      await expect(target).toHaveAttribute("data-committed-value", value, {
        timeout: 3000,
      });
      return;
    } catch (error) {
      if (attempt === 1) throw error;
    }
  }
}

export async function readFirst(page: Page, expected: string) {
  await page
    .getByRole("button", { name: /^(Read row |读取第 )/ })
    .first()
    .click();
  await expect(cell(page, "data")).toHaveText(expected);
}

export async function writeFirst(page: Page, value: string) {
  await edit(page, "data", value);
  await page
    .getByRole("button", { name: /^(Write row |写入第 )/ })
    .first()
    .click();
}

export async function settings(page: Page, section: "Plugins" | "Workspace") {
  await page
    .getByRole("button", { name: /^(Settings|设置)$/, exact: true })
    .click();
  const modal = page.locator(".settings-modal");
  await modal
    .getByRole("tab", {
      name: section === "Plugins" ? /^(Plugins|插件)$/ : /^(Workspace|工作区)$/,
      exact: true,
    })
    .click();
  return modal;
}

export async function closeSettings(page: Page) {
  await page.locator(".settings-modal .ant-modal-close").click();
  await expect(page.locator(".settings-modal")).toBeHidden();
}
