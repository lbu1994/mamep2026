import { expect, test, type Locator, type Page } from "@playwright/test";

const BASE_URL = `http://localhost:${process.env.MAMEP_E2E_PORT ?? 5173}/?mockTransport=1`;

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15_000,
  });
  await expect(page.locator('[data-startup-hydrated="true"]')).toHaveCount(1);
}

function dataRows(page: Page): Locator {
  return page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
  );
}

async function setAddress(row: Locator, address: string): Promise<void> {
  const cell = row.locator('[data-register-cell="address"]');
  await cell.click();
  await cell.fill(address);
  await cell.press("Enter");
}

test("editable cell names localize immediately and distinguish rows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openApp(page);

  const rows = dataRows(page);
  const first = rows.nth(0);
  const second = rows.nth(1);
  await setAddress(first, "1000");
  await setAddress(second, "1001");

  const enFirstData = first.locator('[data-register-cell="data"]');
  const enSecondData = second.locator('[data-register-cell="data"]');
  await expect(enFirstData).toHaveAttribute(
    "aria-label",
    "Data, row 1, address 1000, table type HOLDING REGISTERS (R/W)",
  );
  await expect(enSecondData).toHaveAttribute(
    "aria-label",
    "Data, row 2, address 1001, table type HOLDING REGISTERS (R/W)",
  );
  await expect(first.locator('[data-register-cell="name"]')).toHaveAttribute(
    "aria-label",
    "Name, row 1, address 1000, table type HOLDING REGISTERS (R/W)",
  );
  await expect(first.locator('[data-register-cell="comment"]')).toHaveAttribute(
    "aria-label",
    "Comment, row 1, address 1000, table type HOLDING REGISTERS (R/W)",
  );
  await expect(first.locator('[data-register-cell="address"]')).toHaveAttribute(
    "aria-label",
    "Address[DEC], row 1, address 1000, table type HOLDING REGISTERS (R/W)",
  );

  await page
    .getByRole("button", { name: "Settings", exact: true })
    .evaluate((element) => (element as HTMLElement).click());
  const language = page.getByTestId("settings-language-select");
  await expect(language).toBeVisible();
  await language.click();
  await page
    .locator(".ant-select-dropdown:visible .ant-select-item-option")
    .filter({ hasText: "中文" })
    .first()
    .click();
  await page.locator(".settings-modal .ant-modal-close").first().click();
  await expect(
    page.locator(".settings-modal"),
  ).toBeHidden();

  await expect(first.locator('[data-register-cell="data"]')).toHaveAttribute(
    "aria-label",
    "数据，第 1 行，地址 1000，表类型：多个保持寄存器（读/写）",
  );
  await expect(second.locator('[data-register-cell="data"]')).toHaveAttribute(
    "aria-label",
    "数据，第 2 行，地址 1001，表类型：多个保持寄存器（读/写）",
  );
  await expect(first.locator('[data-register-cell="name"]')).toHaveAttribute(
    "aria-label",
    "名称，第 1 行，地址 1000，表类型：多个保持寄存器（读/写）",
  );
  await expect(first.locator('[data-register-cell="comment"]')).toHaveAttribute(
    "aria-label",
    "备注，第 1 行，地址 1000，表类型：多个保持寄存器（读/写）",
  );
  await expect(first.locator('[data-register-cell="address"]')).toHaveAttribute(
    "aria-label",
    "地址[十进制]，第 1 行，地址 1000，表类型：多个保持寄存器（读/写）",
  );

  await expect(page.getByRole("columnheader", { name: "轮询", exact: true })).toBeVisible();
  const settings = page.getByRole("button", { name: "表格", exact: true });
  const radix = page.getByRole("menuitem", { name: /地址.*进制/ });
  const decimal = page.getByRole("menuitemradio").filter({ hasText: /^十进制$/ });
  await settings.hover();
  await radix.hover();
  await expect(decimal).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio").filter({ hasText: /^十六进制$/ }).click();
  await expect(page.getByRole("columnheader", { name: /地址.*十六进制/ })).toBeVisible();
  await settings.hover();
  await radix.hover();
  await decimal.click();
  await page.locator(".register-table__grip-heading:visible").click({ button: "right" });
  for (const name of ["选择全部行", "反选当前页", "清除选择", "选择奇数行", "选择偶数行"]) {
    await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
  }
  await first.locator('[data-register-cell="name"]').click();
  await expect(
    first.locator('input[data-register-cell="name"]'),
  ).toHaveAttribute(
    "aria-label",
    "名称，第 1 行，地址 1000，表类型：多个保持寄存器（读/写）",
  );
});
