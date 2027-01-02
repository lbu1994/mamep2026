import { expect, test, type Page } from "@playwright/test";
import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
import { fileAction, createTraceForCurrentTable, traceUrl } from "./trace-fixture";

async function openApp(page: Page): Promise<void> {
  await page.goto(traceUrl);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

function firstRow(page: Page) {
  return page
    .locator(".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]")
    .first();
}

test("Trace uses the chosen source without switching the active table", async ({ page }) => {
  await openApp(page);
  const name = firstRow(page).locator('[data-register-cell="name"]');
  await name.click();
  await name.fill("Source voltage");
  await name.press("Enter");
  await addHoldingTable(page);
  const create = page.getByTestId("new-trace");
  const picker = page.getByRole("dialog", { name: "New Trace", exact: true });
  await create.press("Enter");
  const current = picker.getByRole("button", { name: /HOLDING REGISTERS 2.*Current table/ });
  await expect(current).toBeVisible();
  await current.focus();
  await expect(current).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await expect(page.locator(".trace-item, .ts-window")).toHaveCount(0);
  await create.click();
  await picker.getByRole("button", { name: /HOLDING REGISTERS 1/ }).press("Enter");
  await expect(page.locator(".sheet-item--active")).toHaveText("HOLDING REGISTERS 2");
  await expect(page.locator(".trace-item small")).toHaveText("HOLDING REGISTERS 1");
  const trace = page.getByRole("dialog", { name: "Trace 1", exact: true });
  await expect(trace.locator(".ts-sheet")).toHaveText("HOLDING REGISTERS 1");
  await trace.getByRole("button", { name: "Add channels", exact: true }).click();
  await expect(page.locator(".ts-choices")).toContainText("Source voltage");
});

test("Trace lists configurations across tables and manages them in the drawer", async ({ page }) => {
  await openApp(page);
  const group = page.getByRole("region", { name: "Trace", exact: true });
  const create = group.getByRole("button", { name: "New Trace" });
  const close = page.locator(".ts-window").getByRole("button", { name: "Close", exact: true });
  await create.click();
  await page.getByRole("button", { name: /HOLDING REGISTERS 1.*Current table/ }).click();
  await close.click();
  await addHoldingTable(page);
  await create.click();
  await page.getByRole("button", { name: /HOLDING REGISTERS 2.*Current table/ }).click();
  await expect(group.getByRole("button", { name: "Trace 2 · HOLDING REGISTERS 2 · Open" })).toBeVisible();
  await group.getByRole("button", { name: "Manage configuration Trace 2" }).click();
  const remove = page.getByRole("menuitem", { name: "Delete configuration" });
  await expect(remove).toBeDisabled();
  await page.keyboard.press("Escape");
  await close.click();
  await group.getByRole("button", { name: "Manage configuration Trace 1" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const rename = page.getByRole("dialog", { name: "Rename" });
  await rename.getByRole("textbox").fill("Voltage");
  await rename.getByRole("button", { name: "Apply" }).click();
  await expect(rename).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  const drawer = page.getByRole("button", { name: "Open table list" });
  await drawer.click();
  await group.getByRole("button", { name: "Voltage · HOLDING REGISTERS 1 · Closed" }).click();
  await expect(group).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Voltage" })).toBeVisible();
  await close.click();
  await drawer.click();
  await group.getByRole("button", { name: "Manage configuration Voltage" }).click();
  await remove.click();
  await page.getByRole("dialog", { name: "Delete configuration" })
    .getByRole("button", { name: "Delete configuration" }).click();
  await expect(group.getByText("Voltage")).toHaveCount(0);
  await expect(group.getByText("Trace 2")).toBeVisible();
  await create.click();
  await page.getByRole("dialog", { name: "New Trace" }).getByRole("button", { name: /HOLDING REGISTERS 1/ }).click();
  await expect(group).toBeHidden();
  await expect(page.locator(".ts-window")).toBeVisible();
  const more = page.locator(".ts-title").getByRole("button", { name: "More", exact: true });
  await more.press("Enter");
  await expect(page.locator(".ts-source-name")).toBeVisible();
  await expect(page.locator(".ts-source-name")).toContainText("HOLDING REGISTERS 1");
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await expect(page.locator(".ts-source-name")).toBeHidden();
});

test("Sidebar opens Trace and Play keeps the page responsive", async ({ page }) => {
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
  await expect(page.locator(".table-toolbar").getByTestId("new-trace")).toHaveCount(0);
  await createTraceForCurrentTable(page);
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
  await fileAction(trace, "Clear");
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
  const item = page.getByRole("region", { name: "Trace" }).getByRole("button", {
    name: open ? /^Trace 1 · .* · Open$/ : /^Trace 1 · .* · Closed$/,
  });
  await expect(item).toHaveAccessibleDescription(open ? "Show window" : "Reopen");
  await item.click();
}
test("existing Trace moves forward without remounting or resetting its position", async ({
  page,
}) => {
  await openApp(page);
  const open = () => createTraceForCurrentTable(page);
  await open();
  const firstWindow = page.getByRole("dialog", { name: "Trace 1", exact: true });
  await expect(firstWindow).toBeFocused();
  const firstId = await firstWindow.getAttribute("id");
  const title = firstWindow.locator(".ts-title");
  const box = await title.boundingBox();
  if (!box) throw new Error("Missing Trace title");
  await page.mouse.move(box.x + 30, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + 110, { steps: 4 });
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
