import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";

// Each case edits five rows and verifies two complete paste/undo/redo cycles.
test.setTimeout(90_000);

function rows(page: Page) {
  return page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
  );
}

async function resetRows(page: Page, count: number) {
  const panel = page.locator(".register-table-tabs .ant-tabs-content-active");
  await expect(rows(page).first()).toBeVisible();
  await panel.locator(".ant-table-thead .ant-checkbox-input").check();
  await page.keyboard.press("Delete");
  await expect(rows(page)).toHaveCount(0);
  for (let index = 0; index < count; index += 1) {
    await page.keyboard.press("Control+i");
  }
  await expect(rows(page)).toHaveCount(count);
}

async function clickRowCommand(page: Page, row: Locator, name: RegExp) {
  await row.getByRole("checkbox", { name: /drag to reorder/i }).click({ button: "right" });
  const command = page.getByRole("menuitem", { name });
  const dropdown = page.locator(".ant-dropdown").filter({ has: command });
  // 菜单项可见时弹层可能仍在缩放，按下和松开鼠标会落在不同位置。
  await expect(dropdown).toBeVisible();
  await expect(dropdown).not.toHaveClass(/ant-slide-\w+-(appear|enter)/);
  await command.click();
  await expect(command).toBeHidden();
}

for (const entry of ["keyboard", "menu"] as const) {
  test(`cross-table Shift-selected rows via ${entry}`, async ({ page }) => {
    await page.addInitScript(() => {
      let clipboard =
        "Name,Address,Data,Type,Comment\nOld row,99,0001,hex,Old clipboard";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            clipboard = text;
          },
          readText: async () => clipboard,
        },
      });
    });
    await page.goto(`http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`);
    await expect(page.locator(".ant-layout-header")).toContainText("Online");
    await resetRows(page, 5);
    const expectedFields = Array.from({ length: 5 }, (_, index) => ({
      name: `Row ${index}, "copied"`,
      address: index === 2 ? "32-33" : String(16 + index),
      data: index === 2 ? "1234 ABCD" : `000${index + 1}`,
      comment: `Comment ${index}`,
    }));
    for (const [index, values] of expectedFields.entries()) {
      for (const [column, value] of Object.entries(values)) {
        const cell = rows(page)
          .nth(index)
          .locator(`[data-register-cell="${column}"]`);
        await cell.click();
        await cell.fill(value);
        await cell.press("Enter");
      }
    }
    const sourceIds = await rowIds(page);
    await addHoldingTable(page);
    await expect(
      page.locator(".workspace-tabs .ant-tabs-tab-active"),
    ).toContainText("HOLDING REGISTERS 2");
    await resetRows(page, 1);
    const targetIds = await rowIds(page);
    await page
      .getByRole("tab", { name: "HOLDING REGISTERS 1", exact: true })
      .click();
    await expect(rows(page)).toHaveCount(5);
    const sourceRows = rows(page);
    await sourceRows
      .nth(0)
      .locator(".ant-table-selection-column input")
      .check();
    await sourceRows
      .nth(2)
      .locator(".ant-table-selection-column input")
      .click({ modifiers: ["Shift"] });
    await expect(
      sourceRows.locator(".ant-table-selection-column input:checked"),
    ).toHaveCount(3);
    if (entry === "keyboard") {
      await page.keyboard.press("Control+c");
    } else {
      await clickRowCommand(page, sourceRows.nth(2), /Copy Row/);
    }
    await expect(
      sourceRows.locator(".ant-table-selection-column input:checked"),
    ).toHaveCount(3);
    await expect
      .poll(async () => {
        const clipboard = await page.evaluate(() =>
          navigator.clipboard.readText(),
        );
        return clipboard.split("\n").length;
      })
      .toBe(4);
    await page
      .getByRole("tab", { name: "HOLDING REGISTERS 2", exact: true })
      .click();
    await expect(rows(page)).toHaveCount(1);
    for (const repetition of [1, 2]) {
      if (entry === "keyboard") {
        await rows(page)
          .last()
          .locator(".ant-table-selection-column input")
          .check();
        await page.keyboard.press("Control+v");
      } else {
        await clickRowCommand(page, rows(page).last(), /Paste Row/);
      }
      await expect(rows(page)).toHaveCount(1 + 3 * repetition);
      const indexes = [0, 1, 2];
      for (const [offset, index] of indexes.entries()) {
        const expected = expectedFields[index];
        if (expected === undefined)
          throw new Error("Missing expected source row");
        const row = rows(page).nth(3 * (repetition - 1) + offset);
        for (const [column, value] of Object.entries(expected)) {
          await expect(
            row.locator(`[data-register-cell="${column}"]`),
          ).toHaveText(value);
        }
        await expect(row.locator('[data-register-cell="type"]')).toContainText(
          "HEX",
        );
      }
    }
    const pastedIds = await rowIds(page);
    expect(pastedIds.at(-1)).toBe(targetIds[0]);
    expect(new Set([...sourceIds, ...pastedIds]).size).toBe(12);
    // Each paste is one history entry; redo restores the same row identities.
    await page.keyboard.press("Control+z");
    await expect(rows(page)).toHaveCount(4);
    expect(await rowIds(page)).toEqual([...pastedIds.slice(0, 3), ...targetIds]);
    await page.keyboard.press("Control+z");
    await expect(rows(page)).toHaveCount(1);
    expect(await rowIds(page)).toEqual(targetIds);
    await page.keyboard.press("Control+Shift+z");
    await expect(rows(page)).toHaveCount(4);
    await page.keyboard.press("Control+y");
    await expect(rows(page)).toHaveCount(7);
    expect(await rowIds(page)).toEqual(pastedIds);
    await page
      .getByRole("tab", { name: "HOLDING REGISTERS 1", exact: true })
      .click();
    await expect(rows(page)).toHaveCount(5);
    expect(await rowIds(page)).toEqual(sourceIds);
  });
}

async function rowIds(page: Page): Promise<string[]> {
  return rows(page).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-row-key") ?? ""),
  );
}
