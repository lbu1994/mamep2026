import { expect, test, type Page } from "@playwright/test";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

function firstRow(page: Page) {
  return page
    .locator(".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]")
    .first();
}

test("Toolbar opens Trace and Play keeps the page responsive", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await openApp(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __mamepMock: { setRegister(address: number, value: number): void };
      }
    ).__mamepMock.setRegister(1, 0x0010);
  });

  const address = firstRow(page).locator('[data-register-cell="address"]');
  await expect(async () => {
    if ((await address.getAttribute("role")) === "button") await address.click();
    await expect(address).toHaveJSProperty("tagName", "INPUT", { timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await address.fill("1");
  await address.press("Enter");

  await firstRow(page)
    .getByRole("checkbox", { name: /drag to reorder/i })
    .click({ button: "right" });

  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Open Trace", exact: true })).toHaveCount(0);
  await page.mouse.click(15, 15);
  await page.getByTestId("new-trace").first().click();
  const trace = page.locator(".ts-window");
  const button = (name: string) => trace.getByRole("button", { name, exact: true }).first();
  await button("Add channels").click();
  await page.locator(".ts-choices input").first().check();
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await button("Data").click();
  const rows = trace.locator("tr[data-round]");
  await expect(trace).toHaveAccessibleName("Trace 1");
  await expect(trace.getByRole("spinbutton", { name: "Interval" })).toHaveValue("100");
  await expect(trace.locator(".ts-status b").nth(1)).toHaveText("0");
  await expect(rows).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.readyState)).toBe("complete");
  await button("Start").click();
  await expect(rows.nth(1)).toBeVisible();
  await expect(rows.first()).toContainText("16");
  await button("Pause").click();
  await expect(trace.locator(".ts-state")).toHaveText("Paused");
  await button("Statistics").click();
  const mean = trace.locator('[data-metric="mean"]');
  await expect(mean).toHaveText("16");
  await button("Clear").click();
  await page.getByText("Discard samples", { exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(mean).toHaveText("--");
  await button("Resume").click();
  await expect(rows.nth(1)).toBeVisible();
  await activate(page, true);
  await expect(trace).toHaveCount(1);
  await expect(trace).toBeFocused();
  await expect(button("Pause")).toBeEnabled();
  await button("Stop").click();
  await expect(mean).toHaveText("16");
  await button("Close").click();
  await page.getByText("Discard samples", { exact: true }).click();
  await expect(trace).toBeHidden();
  await activate(page, false);
  await expect(rows).toHaveCount(0);
  await expect(button("Start")).toBeEnabled();
  expect(errors).toEqual([]);
});
async function activate(page: Page, open: boolean) {
  if (open) {
    const title = page.locator(".ts-window").last().locator(".ts-title");
    const box = await title.boundingBox();
    if (!box) throw Error("Missing title");
    await page.mouse.move(box.x + 100, box.y + 18);
    await page.mouse.down();
    await page.mouse.move(130, 210, { steps: 5 });
    await page.mouse.up();
  }
  await page.getByRole("button", { name: "Manage Trace windows" }).first().click();
  await page
    .getByText("Trace 1 " + String.fromCharCode(183) + (open ? " Open" : " Closed"), {
      exact: true,
    })
    .hover();
  await page.getByText(open ? "Show window" : "Reopen", { exact: true }).click();
}
test("existing Trace moves forward without remounting or resetting its position", async ({
  page,
}) => {
  await openApp(page);
  const open = () => page.getByTestId("new-trace").first().click();
  await open();
  const firstWindow = page.getByRole("dialog", { name: "Trace 1", exact: true });
  await expect(firstWindow).toBeFocused();
  const firstId = await firstWindow.getAttribute("id");
  const title = firstWindow.locator(".ts-title");
  const box = await title.boundingBox();
  if (!box) throw new Error("Missing Trace title");
  await page.mouse.move(box.x + 30, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x - 210, box.y + 110, { steps: 4 });
  await page.mouse.up();
  const position = await firstWindow.boundingBox();
  // A property on this node proves React keeps the same mounted window.
  await firstWindow.evaluate((element) => {
    element.setAttribute("data-instance", "original");
  });

  await open();
  const secondWindow = page.getByRole("dialog", { name: "Trace 2", exact: true });
  await expect(secondWindow).toBeFocused();
  await expect(page.locator(".ts-window").last()).toHaveAccessibleName("Trace 2");
  await activate(page, true);
  await expect(page.locator(".ts-window")).toHaveCount(2);
  await expect(page.locator(".ts-window").last()).toHaveAccessibleName("Trace 1");
  await expect(firstWindow).toBeFocused();
  await expect(firstWindow).toHaveAttribute("data-instance", "original");
  expect(await firstWindow.boundingBox()).toEqual(position);
  const otherBox = await secondWindow.boundingBox();
  if (!position || !otherBox) throw new Error("Missing window bounds");
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest(".ts-window")?.getAttribute("id"),
    {
      x: Math.max(position.x, otherBox.x) + 10,
      y: Math.max(position.y, otherBox.y) + 10,
    },
  );
  expect(hit).toBe(firstId);
});
