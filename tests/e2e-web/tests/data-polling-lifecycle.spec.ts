import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";

interface MockDevice {
  setRegister(address: number, value: number): void;
  getRegister(address: number): number | null;
  setResponseDelayMs(delayMs: number): void;
  getTraffic(): Array<{ direction: "request" | "response"; timestamp: number }>;
}

async function saveEvidence(info: TestInfo, name: string, evidence: unknown) {
  const file = info.outputPath(`${name}.json`);
  await writeFile(file, JSON.stringify(evidence, null, 2));
  await info.attach(name, { path: file, contentType: "application/json" });
}

// Keep the browser's normal background scheduling policy for this suite.
test.use({
  channel: "msedge",
  launchOptions: {
    ignoreDefaultArgs: [
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  },
});

function row(page: Page) {
  return page
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .first();
}
async function traffic(page: Page) {
  return page.evaluate(() =>
    (window as unknown as { __mamepMock: MockDevice }).__mamepMock.getTraffic(),
  );
}
async function setup(page: Page) {
  await page.goto("http://localhost:5173/?mockTransport=1");
  await expect(page.getByRole("button", { name: /^Online/ })).toBeVisible({
    timeout: 15_000,
  });
  const address = row(page).locator('[data-register-cell="address"]');
  await address.click();
  await address.fill("1");
  await address.press("Enter");
  await page.evaluate(() => {
    const device = (window as unknown as { __mamepMock: MockDevice })
      .__mamepMock;
    device.setRegister(1, 16);
    device.setResponseDelayMs(10);
  });
}

test("focused Data accepts successful polling, preserves failed input, and never writes on Type changes", async ({
  page,
}, info) => {
  await setup(page);
  const data = row(page).locator('[data-register-cell="data"]');
  const wp = row(page).getByRole("switch", { name: /^Poll row/ });
  await wp.click();
  await expect(data).toHaveAttribute("data-committed-value", "0010");
  await data.click();
  await data.fill("ffff");
  await expect(data).toHaveValue("0010");
  await expect(data).toBeFocused();
  await expect(wp).toBeChecked();
  await page.evaluate(() =>
    (window as unknown as { __mamepMock: MockDevice }).__mamepMock.setRegister(
      1,
      32,
    ),
  );
  await expect(data).toHaveValue("0020");
  await data.press("Tab");
  await wp.click();
  await expect(wp).not.toBeChecked();
  await data.click();
  await data.fill("ab");
  await data.press("Enter");
  await expect(data).toHaveAttribute("data-committed-value", "00AB");
  await row(page)
    .getByRole("button", { name: /^Write row/ })
    .click();
  await expect(data).toHaveAttribute("data-committed-value", "00AB");
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { __mamepMock: MockDevice }
        ).__mamepMock.getRegister(1),
      ),
    )
    .toBe(171);

  const type = row(page).locator('[data-register-cell="type"]');
  await type.click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText("Unsigned Dec.", { exact: true })
    .click();
  await page.getByRole("menuitemcheckbox", { name: "Scale ×1", exact: true }).click();
  await expect(data).toHaveAttribute("data-committed-value", "171");
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { __mamepMock: MockDevice }
      ).__mamepMock.getRegister(1),
    ),
  ).toBe(171);

  // Address 512 belongs to the fixture's read-error range.
  const address = row(page).locator('[data-register-cell="address"]');
  await address.click();
  await address.fill("512");
  await address.press("Enter");
  await wp.click();
  await expect(
    row(page).locator('[data-polling-state="failure"]'),
  ).toBeVisible();
  await data.click();
  await data.fill("invalid");
  await expect
    .poll(
      async () =>
        (await traffic(page)).filter((event) => event.direction === "response")
          .length,
    )
    .toBeGreaterThan(4);
  await expect(data).toHaveValue("invalid");
  await data.press("Tab");
  await expect(data).toHaveAttribute("data-committed-value", "invalid");
  await expect(wp).toBeChecked();
  await wp.click();
  await saveEvidence(info, "request-response-timeline", await traffic(page));
});
