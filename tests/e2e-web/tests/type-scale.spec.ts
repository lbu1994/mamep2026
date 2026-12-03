import { expect, test, type Locator, type Page } from "./helpers/test";
import { waitForAutosave } from "./helpers/autosave";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

function table(page: Page) {
  return page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table",
  );
}

async function choose(
  page: Page,
  control: Locator,
  value: string,
  label: string,
) {
  if (await control.evaluate((element) => element.tagName === "SELECT")) {
    await control.selectOption(value);
  } else {
    await control.click();
    await page
      .locator(".ant-select-dropdown:visible .ant-select-item-option")
      .filter({
        hasText: new RegExp(
          `^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        ),
      })
      .click();
  }
}

for (const mobile of [false, true]) {
  test(`Type and Scale share a row and restore saved decimal settings (mobile: ${mobile})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(
      mobile ? { width: 390, height: 844 } : { width: 1600, height: 900 },
    );
    await page.goto(BASE_URL);
    await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
    const row = table(page).locator("[data-row-key]").first();
    const typeCell = row.locator('[data-column-key="type"]');
    const type = typeCell.getByRole("combobox", { name: "Type", exact: true });
    const scale = typeCell.getByRole("combobox", {
      name: "Scale",
      exact: true,
    });
    await expect(type).toBeVisible();
    await expect(
      table(page).getByRole("columnheader", { name: "Scale", exact: true }),
    ).toHaveCount(0);
    await expect(scale).toHaveCount(0);
    const initialHeight = await row.evaluate(
      (element) => element.getBoundingClientRect().height,
    );
    await choose(page, type, "unsigned", "Unsigned Dec.");
    await expect(scale).toBeEnabled();
    await choose(page, scale, "0.01", "0.01");
    await choose(page, type, "signed", "Signed Dec.");
    await expect(typeCell).toContainText("0.01");
    await waitForAutosave(page);
    const geometry = await typeCell.evaluate((cell) => {
      const typeBox = cell
        .querySelector(".register-table__type-control")
        ?.getBoundingClientRect();
      const scaleBox = cell
        .querySelector(".register-table__scale-control")
        ?.getBoundingClientRect();
      if (!typeBox || !scaleBox) throw new Error("Missing merged controls");
      return {
        typeRight: typeBox.right,
        scaleLeft: scaleBox.left,
        typeTop: typeBox.top,
        scaleTop: scaleBox.top,
        scaleWidth: scaleBox.width,
        scaleRight: scaleBox.right,
        cellRight: cell.getBoundingClientRect().right,
      };
    });
    expect(geometry.scaleLeft - geometry.typeRight).toBeCloseTo(4, 0);
    expect(geometry.typeTop).toBeCloseTo(geometry.scaleTop, 0);
    expect(geometry.scaleWidth).toBeCloseTo(80, 0);
    expect(geometry.scaleRight).toBeLessThanOrEqual(geometry.cellRight);
    expect(
      await row.evaluate((element) => element.getBoundingClientRect().height),
    ).toBe(initialHeight);
    await typeCell.screenshot({
      path: testInfo.outputPath("merged-type-cell.png"),
    });
    await page.reload();
    await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
    await expect(typeCell).toContainText("Signed Dec.");
    await expect(typeCell).toContainText("0.01");
    await expect(scale).toBeEnabled();
    await choose(page, type, "hex", "HEX");
    await expect(scale).toHaveCount(0);
    await choose(page, type, "unsigned", "Unsigned Dec.");
    if (mobile) await expect(scale).toHaveValue("1");
    else
      await expect(
        typeCell.locator(".register-table__scale-control .ant-select-content"),
      ).toHaveText("1");
  });
}
