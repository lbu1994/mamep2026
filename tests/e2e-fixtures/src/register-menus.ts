import { expect, type Frame, type Page } from "@playwright/test";

export async function openCommandMenu(
  scope: Page | Frame,
  name: "Table" | "Communication",
) {
  const trigger = scope.getByRole("button", { name, exact: true });
  await trigger.hover();
  const menu = scope.getByRole("menu", { name, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

async function openTableOption(scope: Page | Frame, name: RegExp) {
  const menu = await openCommandMenu(scope, "Table");
  await menu.getByRole("menuitem", { name }).hover();
}

export async function setRadixHex(scope: Page | Frame) {
  await openTableOption(scope, /Address (DEC|HEX)/);
  await scope.getByRole("menuitemradio").filter({ hasText: /^HEX$/ }).click();
  await expect(
    scope.getByRole("columnheader", { name: /Address.*HEX/ }),
  ).toBeVisible();
}

export async function setWriteVerify(scope: Page | Frame, option: string) {
  await openTableOption(scope, /Write verification/);
  await scope
    .getByRole("menuitemradio")
    .filter({ has: scope.getByText(option, { exact: true }) })
    .click();
  await expectWriteVerify(scope, option);
}

export async function expectWriteVerify(scope: Page | Frame, option: string) {
  await openTableOption(scope, /Write verification/);
  const item = scope
    .getByRole("menuitemradio")
    .filter({ has: scope.getByText(option, { exact: true }) });
  await expect(item).toHaveAttribute("aria-checked", "true");
  await scope.getByRole("columnheader", { name: "Name", exact: true }).hover();
  await expect(item).toBeHidden();
}

export async function addHoldingTable(scope: Page | Frame) {
  await scope.getByRole("button", { name: "Table list options" }).click();
  await scope
    .getByRole("menuitem", { name: "Holding registers · R/W", exact: true })
    .click();
}

export async function groupTablesByType(scope: Page | Frame) {
  await scope.getByRole("button", { name: "Table list options" }).click();
  await scope
    .getByRole("menuitem", { name: "Group by table type", exact: true })
    .click();
}
