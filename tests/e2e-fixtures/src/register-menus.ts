import { expect, type Frame, type Page } from "@playwright/test";

export async function openCommandMenu(
  scope: Page | Frame,
  name: "Table" | "Comm",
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
  await openTableOption(scope, /write verification/i);
  await scope
    .getByRole("menuitemradio")
    .filter({ has: scope.getByText(option, { exact: true }) })
    .click();
  await expectWriteVerify(scope, option);
}

export async function expectWriteVerify(scope: Page | Frame, option: string) {
  await openTableOption(scope, /write verification/i);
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

/**
 * 确保侧栏按表类型分组（幂等）。
 *
 * 菜单项文案随当前状态在「Group by Table Type / Show Flat List」之间切换，
 * 因此重复调用不能在已分组时再点一次（那会切回平铺，后续依赖分组标题的
 * 断言随之失效）。这里先读取当前状态，只在不满足时才切换。
 */
export async function groupTablesByType(scope: Page | Frame) {
  await scope.getByRole("button", { name: "Table list options" }).click();
  const group = scope.getByRole("menuitem", {
    name: "Group by Table Type",
    exact: true,
  });
  const flat = scope.getByRole("menuitem", {
    name: "Show Flat List",
    exact: true,
  });
  await expect(group.or(flat)).toBeVisible();
  if (await group.isVisible()) {
    await group.click();
    await expect(group).toHaveCount(0);
    return;
  }
  // 已分组：再次点击触发器收起菜单（Frame 上无法直接发按键，点击两处通用）。
  await scope.getByRole("button", { name: "Table list options" }).click();
  await expect(flat).toHaveCount(0);
}
