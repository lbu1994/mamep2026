import { expect, type Frame, type Page } from "@playwright/test";

export async function openCommandMenu(
  scope: Page | Frame,
  name: "Table" | "Comm",
) {
  const label = name === "Table" ? /^(Table|表格)$/ : /^(Comm|通信)$/;
  const trigger = scope.getByRole("button", { name: label, exact: true });
  const menu = scope.getByRole("menu", { name: label, exact: true });
  await trigger.hover();
  // 新建或切换活动表时工具栏可能整体重挂载：鼠标已停在触发器位置后，新节点
  // 不会再收到 pointerenter，hover 便打不开菜单（真实端口 e2e 曾因此偶发失败）。
  // 此时补一次程序化 click（该触发器只负责展开菜单，无其他副作用）。
  try {
    await expect(menu).toBeVisible({ timeout: 1500 });
  } catch {
    // 仅当菜单仍未展开时补 click；已展开时再点会把它收起。
    if ((await trigger.getAttribute("aria-expanded")) !== "true") {
      await trigger.evaluate((el) => (el as HTMLElement).click());
    }
    await expect(menu).toBeVisible();
  }
  return menu;
}

async function openTableOption(scope: Page | Frame, name: RegExp) {
  // 子菜单在 hover 后异步展开；菜单开合动画或工具栏重挂载偶发吞掉 hover，
  // 导致子项一直不出现。整段重试（hover 与展开菜单均幂等），不使用固定 sleep。
  await expect(async () => {
    const menu = await openCommandMenu(scope, "Table");
    await menu.getByRole("menuitem", { name }).hover();
    await expect(scope.getByRole("menuitemradio").first()).toBeVisible({
      timeout: 500,
    });
  }).toPass({ timeout: 5_000 });
}

export async function setRadixHex(scope: Page | Frame) {
  await openTableOption(scope, /Address|地址/);
  await scope
    .getByRole("menuitemradio")
    .filter({ hasText: /^(HEX|十六进制)$/ })
    .click();
  await expect(
    scope.getByRole("columnheader", { name: /^(Address.*HEX|地址\[十六进制\])/ }),
  ).toBeVisible();
}

export async function setWriteVerify(scope: Page | Frame, option: string) {
  await openTableOption(scope, /Write Verification|Writing|写后回读/i);
  const optionPattern =
    option === "OFF" ? /^(OFF|关闭)$/ : /^(ON|开启)$/;
  await scope
    .getByRole("menuitemradio")
    .filter({ hasText: optionPattern })
    .click();
  await expectWriteVerify(scope, option);
}

export async function expectWriteVerify(scope: Page | Frame, option: string) {
  await openTableOption(scope, /Write Verification|Writing|写后回读/i);
  const optionPattern =
    option === "OFF" ? /^(OFF|关闭)$/ : /^(ON|开启)$/;
  const item = scope
    .getByRole("menuitemradio")
    .filter({ hasText: optionPattern });
  await expect(item).toHaveAttribute("aria-checked", "true");
  await scope
    .getByRole("columnheader", { name: /^(Name|名称)$/, exact: true })
    .hover();
  await expect(item).toBeHidden();
}

export async function addHoldingTable(scope: Page | Frame) {
  await scope
    .getByRole("button", { name: /^(Table list options|表列表选项)$/ })
    .click();
  await scope
    .getByRole("menuitem", {
      name: /Holding registers · R\/W|多个保持寄存器（读\/写）|保持寄存器 · 读写/,
    })
    .last()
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
  const trigger = scope.getByRole("button", {
    name: /^(Table list options|表列表选项)$/,
  });
  const group = scope.getByRole("menuitem", {
    name: /^(Group by Table Type|按表类型分组)$/,
    exact: true,
  });
  const flat = scope.getByRole("menuitem", {
    name: /^(Show Flat List|平铺显示表)$/,
    exact: true,
  });
  const groupHead = scope.locator("[data-sheet-group]").first();
  // 菜单开合动画期间菜单项可能短暂脱离文档：isVisible() 这类瞬时采样会误判
  // “已分组”而只关闭菜单，分组实际未生效。这里改用可重试的完整流程，并以
  // 侧栏分组头作为分组已生效的直接证据，失败时重新执行（幂等）。
  await expect(async () => {
    // 关闭可能残留的菜单，保证下一次触发器点击是“打开”。
    await scope.locator("body").press("Escape");
    await trigger.click();
    await expect(group.or(flat)).toBeVisible({ timeout: 2000 });
    if ((await group.count()) > 0) {
      await group.click();
    } else {
      // 已分组：再次点击触发器收起菜单（Frame 上无法直接发按键，点击两处通用）。
      await trigger.click();
    }
    await expect(group).toHaveCount(0);
    await expect(flat).toHaveCount(0);
    await expect(groupHead).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 15_000 });
}
