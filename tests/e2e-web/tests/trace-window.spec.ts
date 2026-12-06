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
    .locator(
      ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
    )
    .first();
}

test("Row menu opens Memory Trace and Play keeps the page responsive", async ({
  page,
}) => {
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
  await address.click();
  await address.fill("1");
  await address.press("Enter");

  await firstRow(page)
    .getByRole("checkbox", { name: /drag to reorder/i })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Trace", exact: true }).click();
  const traceWindow = page.locator(".trace-window");
  await expect(traceWindow).toBeVisible({ timeout: 15_000 });
  await expect(traceWindow).toContainText("M@MEp2006 Advance [Memory Trace]");
  await expect(traceWindow).toContainText("Buffer Size");
  await expect(traceWindow).toContainText("Speed");

  // 打开窗口不应自动采样；只有 Play 才启动追踪。
  await page.waitForTimeout(1500);
  await expect(
    traceWindow.locator(".ant-table-tbody [data-row-key]"),
  ).toHaveCount(0);

  // 窗口打开后主线程仍可执行，而不是停留在冻结的渲染循环中。
  await expect
    .poll(() => page.evaluate(() => document.readyState), { timeout: 5000 })
    .toBe("complete");

  await traceWindow.getByRole("button", { name: "Play" }).click();
  await expect(
    traceWindow.locator(".ant-table-tbody [data-row-key]"),
  ).toHaveCount(2, { timeout: 5000 });
  await expect(traceWindow).toContainText("0010");

  await traceWindow.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(
    traceWindow.getByRole("button", { name: "Pause", exact: true }),
  ).toBeDisabled();
  await expect(traceWindow.getByLabel("Average")).toHaveValue("");
  await traceWindow.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(
    traceWindow.locator(".ant-table-tbody [data-row-key]"),
  ).toHaveCount(0);
  await traceWindow
    .getByRole("button", { name: "Resume", exact: true })
    .click();
  await expect(
    traceWindow.locator(".ant-table-tbody [data-row-key]"),
  ).toHaveCount(2, { timeout: 5000 });

  // Reopening an active Trace preserves its window and sampling state.
  await firstRow(page)
    .getByRole("checkbox", { name: /drag to reorder/i })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Trace", exact: true }).click();
  await expect(traceWindow).toBeVisible();
  await expect(traceWindow).toHaveCount(1);
  await expect(traceWindow).toBeFocused();
  await expect(
    traceWindow.getByRole("button", { name: "Pause", exact: true }),
  ).toBeEnabled();

  await traceWindow.getByRole("button", { name: "Stop" }).click();
  await expect(traceWindow.getByLabel("Average")).not.toHaveValue("");

  await traceWindow.getByRole("button", { name: "Close" }).click();
  await expect(traceWindow).toBeHidden();
  await firstRow(page)
    .getByRole("checkbox", { name: /drag to reorder/i })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Trace", exact: true }).click();
  await expect(
    traceWindow.locator(".ant-table-tbody [data-row-key]"),
  ).toHaveCount(0);
  await expect(
    traceWindow.getByRole("button", { name: "Play", exact: true }),
  ).toBeEnabled();
  expect(errors).toEqual([]);
});

test("existing Trace moves forward without remounting or resetting its position", async ({
  page,
}) => {
  await openApp(page);
  const rows = page.locator(
    ".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]",
  );
  const first = rows.nth(0);
  const second = rows.nth(1);
  const firstId = await first.getAttribute("data-row-key");
  const secondId = await second.getAttribute("data-row-key");
  if (!firstId || !secondId) throw new Error("Missing fixture rows");
  const open = async (index: number) => {
    await rows
      .nth(index)
      .getByRole("checkbox", { name: /drag to reorder/i })
      .click({ button: "right" });
    await page
      .getByRole("menuitem", { name: "Open Trace", exact: true })
      .click();
  };
  await open(0);
  const firstWindow = page.locator(`[data-trace-row-id="${firstId}"]`);
  await expect(firstWindow).toBeFocused();
  const title = firstWindow.locator(".trace-window__title");
  const box = await title.boundingBox();
  if (!box) throw new Error("Missing Trace title");
  await page.mouse.move(box.x + 30, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x - 70, box.y + 110, { steps: 4 });
  await page.mouse.up();
  const position = await firstWindow.boundingBox();
  // A property on this node proves React keeps the same mounted window.
  await firstWindow.evaluate((element) => {
    element.setAttribute("data-instance", "original");
  });
  await open(1);
  await expect(page.locator(".trace-window").last()).toHaveAttribute(
    "data-trace-row-id",
    secondId,
  );
  await open(0);
  await expect(page.locator(".trace-window")).toHaveCount(2);
  await expect(page.locator(".trace-window").last()).toHaveAttribute(
    "data-trace-row-id",
    firstId,
  );
  await expect(firstWindow).toBeFocused();
  await expect(firstWindow).toHaveAttribute("data-instance", "original");
  expect(await firstWindow.boundingBox()).toEqual(position);
  // In the overlapping area, the activated window must win hit testing.
  const secondWindow = page.locator(`[data-trace-row-id="${secondId}"]`);
  const otherBox = await secondWindow.boundingBox();
  if (!position || !otherBox) throw new Error("Missing window bounds");
  const hit = await page.evaluate(
    ({ x, y }) =>
      document
        .elementFromPoint(x, y)
        ?.closest(".trace-window")
        ?.getAttribute("data-trace-row-id"),
    {
      x: Math.max(position.x, otherBox.x) + 10,
      y: Math.max(position.y, otherBox.y) + 10,
    },
  );
  expect(hit).toBe(firstId);
});
