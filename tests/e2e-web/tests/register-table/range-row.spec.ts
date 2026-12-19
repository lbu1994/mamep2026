/** Browser smoke for range expansion, read/write wiring and IndexedDB reload.
 * Validation, value synchronization and clipboard matrices run in lower layers. */
import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

function parentRow(page: Page, index: number) {
  return page
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .nth(index);
}

/** mock 钩子类型（dev-only window.__mamepMock，见 packages/platform/platform-web mock-transport）。 */
interface MamepMockApi {
  setRegister(address: number, value: number): void;
  getRegister(address: number): number | null;
}

/** 通过 mock 钩子预置寄存器值。 */
async function mockSet(
  page: Page,
  address: number,
  value: number,
): Promise<void> {
  await page.evaluate(
    ({ a, v }) => {
      (
        window as unknown as { __mamepMock: MamepMockApi }
      ).__mamepMock.setRegister(a, v);
    },
    { a: address, v: value },
  );
}

test("范围行：输入范围→展开子行→多寄存器读→多值写→写后回读", async ({
  page,
}) => {
  await openApp(page);
  // 用第一行（Normal_01，默认 0x0000）改为范围 "0-1"。
  const first = parentRow(page, 0);
  const address = first.locator('[data-register-cell="address"]');
  await address.click();
  await address.fill("0-1");
  await address.press("Enter");

  // 展开箭头出现；点击展开 → 2 个只读子行（地址 0/1，Data 留空）。
  await expect(first.locator('button[aria-label="Expand row"]')).toBeVisible();
  await first.locator('button[aria-label="Expand row"]').click();
  const childRows = page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key*=':c']",
  );
  await expect(childRows).toHaveCount(2);
  await expect(childRows.locator('[data-register-cell="data"]')).toHaveText(["", ""]);
  await expect(childRows.nth(0)).toContainText("0");
  await expect(childRows.nth(1)).toContainText("1");
  // 子行只读：无 Read/Write 按钮、无拖拽手柄、复选框禁用。
  await expect(
    childRows.nth(0).getByRole("button", { name: /^Read row / }),
  ).toHaveCount(0);
  await expect(
    childRows.nth(0).locator('.register-table__row-grip'),
  ).toHaveCount(0);
  await expect(
    childRows.nth(0).locator("input[type='checkbox']"),
  ).toHaveCount(0);

  // 预置寄存器并多寄存器读：父行 Data 组合值 + 子行各值。
  await mockSet(page, 0x0000, 0x1111);
  await mockSet(page, 0x0001, 0x2222);
  await first.getByRole("button", { name: /^Read row / }).click();
  await expect(first.locator('[data-register-cell="data"]')).toHaveText(
    "1111 2222",
  );
  await expect(childRows.nth(0).locator('[data-register-cell="data"]')).toHaveText(
    "1111",
  );
  await expect(childRows.nth(1).locator('[data-register-cell="data"]')).toHaveText(
    "2222",
  );

  // 地址的起点与数据的右边缘在父子行之间对齐，包括父行显示通信状态点时。
  for (const key of ["address", "data"]) {
    const textEdge = (node: Element) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      return node.closest('[data-column-key="address"]') ? rect.left : rect.right;
    };
    const text = `[data-column-key="${key}"] :is(.register-table__editable-cell-value-wrap__text, .register-table__derived-address)`;
    expect(Math.abs(await first.locator(text).evaluate(textEdge) -
      await childRows.first().locator(text).evaluate(textEdge))).toBeLessThan(1);
  }

  // 多值写（组合文本）+ 写后回读：写入 mock 寄存器并显示绿点。
  const data = first.locator('[data-register-cell="data"]');
  await data.click();
  await data.fill("AAAA BBBB");
  await data.press("Enter");
  await first.getByRole("button", { name: /^Write row / }).click();
  await expect(
    first.locator(".register-table__status-dot--success"),
  ).toBeVisible();
  const written = await page.evaluate(() => ({
    a: (
      window as unknown as { __mamepMock: MamepMockApi }
    ).__mamepMock.getRegister(0x0000),
    b: (
      window as unknown as { __mamepMock: MamepMockApi }
    ).__mamepMock.getRegister(0x0001),
  }));
  expect(written).toEqual({ a: 0xaaaa, b: 0xbbbb });
});

test("范围行子行可编辑化：Name/Data/Type/Scale/Comment 编辑 + 重启恢复（2026-08-27）", async ({
  page,
}) => {
  await openApp(page);
  const first = parentRow(page, 0);
  // 首行改为范围 "0-1" 并展开。
  const address = first.locator('[data-register-cell="address"]');
  await address.click();
  await address.fill("0-1");
  await address.press("Enter");
  await expect(first.locator('button[aria-label="Expand row"]')).toBeVisible();
  await first.locator('button[aria-label="Expand row"]').click();
  const childRows = page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key*=':c']",
  );
  await expect(childRows).toHaveCount(2);

  // 子行 Name/Data/Type/Scale/Comment 可编辑（其余列维持不可用：无 Read/Write、无拖拽、复选框禁用）。
  const child0 = childRows.nth(0);
  const child1 = childRows.nth(1);
  await expect(child0.getByLabel("Scale")).toHaveCount(0);
  await expect(child1.getByLabel("Scale")).toHaveCount(0);
  await expect(child0.getByRole("button", { name: /^Read row / })).toHaveCount(
    0,
  );
  await expect(child0.locator("input[type='checkbox']")).toHaveCount(0);

  // 子行 0 Name / Data / Comment。
  const name0 = child0.locator('[data-register-cell="name"]');
  await name0.click();
  await name0.fill("ChildA");
  await name0.press("Enter");
  const data0 = child0.locator('[data-register-cell="data"]');
  await data0.click();
  await data0.fill("00AB");
  await data0.press("Enter");
  const comment0 = child0.locator('[data-register-cell="comment"]');
  await comment0.click();
  await comment0.fill("First");
  await comment0.press("Enter");
  // 子行 Data 编辑同步父行组合文本（子行 1 未读 → 0）。
  await expect(first.locator('[data-register-cell="data"]')).toHaveText(
    "00AB 0000",
  );

  // 子行 1 Type 切到 Unsigned（Scale 随之可用）+ Data "300"。
  const type1 = child1.locator('[data-register-cell="type"]');
  await type1.click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText("Unsigned Dec.", { exact: true })
    .click();
  await page.getByRole("menuitemcheckbox", { name: "Scale ×1", exact: true }).click();
  await expect(type1).toContainText("Unsigned Dec. ×1");
  const data1 = child1.locator('[data-register-cell="data"]');
  await data1.click();
  await data1.fill("300");
  await data1.press("Enter");
  await expect(first.locator('[data-register-cell="data"]')).toHaveText(
    "00AB 012C",
  );

  // 重启恢复（IndexedDB 自动保存）：先等自动保存落盘，再 reload；展开后子行元数据与值全部还原。
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  const restoredParent = parentRow(page, 0);
  await expect(
    restoredParent.locator('button[aria-label="Expand row"]'),
  ).toBeVisible();
  await restoredParent.locator('button[aria-label="Expand row"]').click();
  const restoredChildren = page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key*=':c']",
  );
  await expect(restoredChildren).toHaveCount(2);
  await expect(
    restoredChildren.nth(0).locator('[data-register-cell="name"]'),
  ).toHaveText("ChildA");
  await expect(
    restoredChildren.nth(0).locator('[data-register-cell="data"]'),
  ).toHaveText("00AB");
  await expect(
    restoredChildren.nth(0).locator('[data-register-cell="comment"]'),
  ).toHaveText("First");
  await expect(
    restoredChildren.nth(1).locator('[data-register-cell="data"]'),
  ).toHaveText("300");
  // 子行 1 Type 已还原为 Unsigned（Scale 下拉仅 unsigned/signed 时可用；且 Data 显示 "300"
  // 而非 hex 的 "012C"，本身即证明 unsigned 类型随工作区持久化）。
  await expect(restoredChildren.nth(1).locator('[data-register-cell="type"]')).toContainText("Unsigned Dec. ×1");
});
