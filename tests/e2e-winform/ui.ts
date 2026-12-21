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
  await target.click();
  const editor = page.locator(`input[data-register-cell="${column}"]:visible`);
  await expect(editor).toBeFocused();
  await editor.fill(value);
  await expect(editor).toHaveValue(value);
  await editor.press("Enter");
  await expect(target).toHaveAttribute("data-committed-value", value);
}

export async function readFirst(page: Page, expected: string) {
  await page
    .getByRole("button", { name: /^Read row / })
    .first()
    .click();
  await expect(cell(page, "data")).toHaveText(expected);
}

export async function writeFirst(page: Page, value: string) {
  await edit(page, "data", value);
  await page
    .getByRole("button", { name: /^Write row / })
    .first()
    .click();
}

export async function settings(page: Page, section: "Plugins" | "Workspace") {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const modal = page.locator(".settings-modal");
  await modal.getByRole("tab", { name: section, exact: true }).click();
  return modal;
}

export async function closeSettings(page: Page) {
  await page.locator(".settings-modal .ant-modal-close").click();
  await expect(page.locator(".settings-modal")).toBeHidden();
}
