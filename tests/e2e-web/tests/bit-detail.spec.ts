import { expect, test, type Locator, type Page } from "./helpers/test";
import { waitForAutosave } from "./helpers/autosave";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
}

function parentRow(page: Page, index = 0) {
  return page
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .nth(index);
}

function bitRows(page: Page) {
  return page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key*=':b']",
  );
}

async function setAddress(
  row: ReturnType<typeof parentRow>,
  address: string,
): Promise<void> {
  const input = row.locator('[data-register-cell="address"]');
  await input.click();
  await input.fill(address);
  await input.press("Enter");
}

async function setBinaryType(
  page: Page,
  row: ReturnType<typeof parentRow>,
): Promise<void> {
  await row.locator('[data-register-cell="type"]').click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText("Binary", { exact: true })
    .click();
}

async function expectBit(row: Locator, value: "1" | "0"): Promise<void> {
  const toggle = row.locator('[data-register-cell="data"]');
  await expect(toggle).toHaveAttribute(
    "aria-checked",
    value === "1" ? "true" : "false",
  );
  await expect(
    toggle.locator(
      value === "1"
        ? ".ant-switch-inner-checked"
        : ".ant-switch-inner-unchecked",
    ),
  ).toHaveText(value);
}

test("bit detail integrates device read, editing and workspace persistence", async ({
  page,
}) => {
  // 此用例同时编辑首尾位，视口容纳全部 16 个展开的虚拟行。
  await page.setViewportSize({ width: 1600, height: 1280 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await openApp(page);
  const first = parentRow(page);
  await setBinaryType(page, first);
  await setAddress(first, "0");
  await page.evaluate(() =>
    (
      window as unknown as {
        __mamepMock: { setRegister(address: number, value: number): void };
      }
    ).__mamepMock.setRegister(0, 0x8001),
  );
  await first.getByRole("button", { name: /^Read row / }).click();
  await expect(first.locator('[data-register-cell="data"]')).toHaveText(
    "10000000 00000001",
    {
      timeout: 8000,
    },
  );

  await first.locator('button[aria-label="Expand row"]').click();
  await expect(bitRows(page)).toHaveCount(16);
  const bit15 = bitRows(page).nth(0);
  await expect(bit15).toContainText("0 Bit 15");
  await expect(bit15.locator("span[title='0x8000']")).toHaveCount(1);
  await expectBit(bit15, "1");
  await expectBit(bitRows(page).nth(15), "1");
  await expect(
    bitRows(page).locator(".register-table__bit-value input"),
  ).toHaveCount(0);

  await bit15.locator('[data-register-cell="data"]').click();
  await expectBit(bitRows(page).nth(0), "0");
  await expect(first.locator('[data-register-cell="data"]')).toHaveText(
    "00000000 00000001",
  );

  const name = bitRows(page).nth(0).locator('[data-register-cell="name"]');
  await name.click();
  await name.fill("Alarm bit");
  await name.press("Enter");
  const comment = bitRows(page)
    .nth(0)
    .locator('[data-register-cell="comment"]');
  await comment.click();
  await comment.fill("alarm");
  await comment.press("Enter");
  await expect(
    bitRows(page).nth(0).locator('[data-register-cell="name"]'),
  ).toHaveText("Alarm bit");
  await expect(
    bitRows(page).nth(0).locator('[data-register-cell="comment"]'),
  ).toHaveText("alarm");

  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await parentRow(page).locator('button[aria-label="Expand row"]').click();
  await expect(bitRows(page)).toHaveCount(16);
  await expect(
    bitRows(page).nth(0).locator('[data-register-cell="name"]'),
  ).toHaveText("Alarm bit");
  await expect(
    bitRows(page).nth(0).locator('[data-register-cell="comment"]'),
  ).toHaveText("alarm");
  expect(errors).toEqual([]);
});

test("coarse-pointer bit switches do not increase row height", async ({
  browser,
}) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1600, height: 1280 },
  });
  const page = await context.newPage();
  try {
    await openApp(page);
    const first = parentRow(page);
    await setBinaryType(page, first);
    await setAddress(first, "0");
    await first.locator('button[aria-label="Expand row"]').click();

    const bit15 = bitRows(page).nth(0);
    await expect(bit15).toBeVisible();
    expect(
      await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
    ).toBe(true);
    await expect(bit15.locator(".ant-table-cell").first()).toHaveCSS(
      "height",
      "45px",
    );
    const toggleHeight = await bit15
      .locator('[data-register-cell="data"]')
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(toggleHeight).toBeLessThanOrEqual(24);
  } finally {
    await context.close();
  }
});
