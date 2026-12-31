import { expect, test, type Page } from "../helpers/test";
import { createTraceForCurrentTable } from "../communication/trace-fixture";

interface MockDevice {
  setRegister(address: number, value: number): void;
  getRegister(address: number): number | null;
}

function row(page: Page) {
  return page
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .first();
}

async function setCount(page: Page, count: number) {
  const address = row(page).locator('[data-register-cell="address"]');
  await address.click();
  await address.fill(count === 1 ? "100" : `100-${99 + count}`);
  await address.press("Enter");
  await expect(address).toHaveAttribute(
    "data-committed-value",
    count === 1 ? "100" : `100-${99 + count}`,
  );
}

async function setWords(page: Page, words: number[]) {
  await page.evaluate((values) => {
    const device = (window as unknown as { __mamepMock: MockDevice })
      .__mamepMock;
    values.forEach((value, index) => device.setRegister(100 + index, value));
  }, words);
}

async function checkExactIntegerTrace(page: Page) {
  await setWords(page, [0x20, 0, 0, 1]);
  await createTraceForCurrentTable(page);
  const trace = page.locator(".ts-window");
  const button = (name: string) => trace.getByRole("button", { name, exact: true }).first();
  await button("Add channels").click();
  await page.locator(".ts-choices input").first().check();
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await button("Data").click();
  await button("Start").click();
  await expect(trace.locator(".ts-readings")).toContainText("9007199254740993");
  await button("Stop").click();
  await button("Statistics").click();
  await expect(trace.locator('[data-metric="mean"]')).toHaveText("--");
  await button("Close").click();
  await page.getByText("Discard samples", { exact: true }).click();
  await expect(trace).toHaveCount(0);
  // 关闭追踪窗后鼠标可能停在轮询开关上，先移开，避免提示层遮挡地址。
  await page.locator(".table-heading strong:visible").first().hover();
  await expect(page.getByRole("tooltip").filter({ hasText: "Poll this row" })).toBeHidden();
}

for (const timezoneId of ["Asia/Shanghai", "America/New_York"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });
    test("keeps UTC dates, millisecond words and exact integer fallback", async ({
      page,
    }) => {
      await page.goto(
        `${process.env.MAMEP_TIMESTAMP_E2E_URL ?? "http://localhost:5173"}/?mockTransport=1`,
      );
      await expect(page.locator(".ant-layout-header")).toContainText("Online", {
        timeout: 15_000,
      });
      await setCount(page, 1);
      const type = row(page).getByRole("combobox", {
        name: "Type",
        exact: true,
      });
      await type.click();
      const option = page
        .getByRole("menuitemcheckbox")
        .filter({ hasText: "Unix timestamp" });
      await expect(option).toHaveAttribute("aria-disabled", "true");
      await type.press("Escape");
      await setCount(page, 2);
      await type.click();
      await option.click();
      await expect(
        row(page).getByRole("combobox", { name: "Scale", exact: true }),
      ).toHaveCount(0);
      await setWords(page, [0x6553, 0xf100]);
      await row(page)
        .getByRole("button", { name: /^Read row/ })
        .click();
      const data = row(page).locator('[data-register-cell="data"]');
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-11-14 22:13:20 UTC",
      );

      await setCount(page, 4);
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-11-14 22:13:20.000 UTC",
      );
      await data.click();
      const input = row(page).locator(".ant-picker input");
      await input.fill("2023-11-14 22:13:20.123");
      await input.press("Enter");
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-11-14 22:13:20.123 UTC",
      );
      await row(page)
        .getByRole("button", { name: /^Write row/ })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const device = (window as unknown as { __mamepMock: MockDevice })
              .__mamepMock;
            return [100, 101, 102, 103].map((address) =>
              device.getRegister(address),
            );
          }),
        )
        .toEqual([0, 0x18b, 0xcfe5, 0x687b]);

      await data.click();
      await input.click();
      await expect(
        page.locator(".ant-picker-dropdown").filter({ visible: true }),
      ).toBeVisible();
      // Selecting a calendar day must keep the editor alive until confirmation.
      await page.locator('.ant-picker-cell[title="2023-11-15"]').click();
      await expect(input).toBeVisible();
      await page.locator(".ant-picker-ok button").click();
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-11-15 22:13:20.123 UTC",
      );

      await data.click();
      await input.click();
      await page.locator('.ant-picker-cell[title="2023-11-16"]').click();
      await expect(input).toHaveValue("2023-11-16 22:13:20.123");
      // 折叠侧栏会重新挂载表格。显式点击按钮，避免固定坐标随布局漂移。
      const collapse = page.locator(".sheet-sidebar__collapse");
      await collapse.click();
      await expect(collapse).toHaveAttribute("aria-expanded", "false");
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-11-16 22:13:20.123 UTC",
      );
      await collapse.click();
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
      await data.click();
      await input.click();
      await page.locator('.ant-picker-cell[title="2023-11-17"]').click();
      await page.locator(".table-heading strong:visible").first().click();
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-11-17 22:13:20.123 UTC",
      );
      await data.click();
      await input.fill("2023-02-29 12:00:00.123");
      await input.press("Enter");
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-02-29 12:00:00.123",
      );
      await expect(data).toHaveClass(/--error/);
      await data.click();
      // An invalid draft reopens as text so the user can correct it without losing it.
      await expect(data).toHaveValue("2023-02-29 12:00:00.123");
      await data.fill("2023-11-15 22:13:20.123 UTC");
      await data.press("Tab");
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "2023-11-15 22:13:20.123 UTC",
      );
      await setWords(page, [0xffff, 0xffff, 0xffff, 0xffff]);
      await row(page)
        .getByRole("button", { name: /^Read row/ })
        .click();
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "18446744073709551615",
      );
      await data.click();
      await expect(row(page).locator(".ant-picker")).toHaveCount(0);
      await data.fill("9007199254740993");
      await data.press("Enter");
      await expect(data).toHaveAttribute(
        "data-committed-value",
        "9007199254740993",
      );
      await checkExactIntegerTrace(page);
      await setCount(page, 3);
      await expect(
        row(page).getByRole("button", { name: /^Read row/ }),
      ).toBeDisabled();
      await expect(
        row(page).getByRole("button", { name: /^Write row/ }),
      ).toBeDisabled();
    });
  });
}
