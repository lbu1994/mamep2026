import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";
import { traceUrl } from "./trace-fixture";
import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";

function grip(page: Page, index: number) {
  return page.getByRole("checkbox", {
    name: new RegExp("Select row " + index + " or|选择第 " + index + " 行"),
  });
}
async function address(page: Page, index: number) {
  const cell = page
    .locator('.register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-register-cell="address"]')
    .nth(index - 1);
  await expect(async () => {
    if ((await cell.getAttribute("role")) === "button") await cell.click();
    await expect(cell).toHaveJSProperty("tagName", "INPUT", { timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await cell.fill(String(index));
  await cell.press("Enter");
}
async function menu(page: Page, index: number) {
  await grip(page, index).click({ button: "right" });
  const item = page.getByRole("menuitem", {
    name: /^Add to Trace|^添加到数据追踪/,
  });
  await expect(item).toBeVisible();
  return item;
}

test("Row menu creates, extends a live Trace, preserves pause and restores channels", async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 950 });
  await page.goto(traceUrl);
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  for (const i of [1, 2, 3, 4]) await address(page, i);
  await grip(page, 2).check();
  await grip(page, 1).check();
  const add = await menu(page, 1);
  await expect(add).toHaveText("Add to Trace (2)");
  await add.click();
  const trace = page.getByRole("dialog", { name: "Trace 1", exact: true });
  const channels = trace.locator(".ts-channel strong");
  await expect(channels).toHaveText(["Normal_01", "Normal_02"]);
  const button = (name: string) => trace.getByRole("button", { name, exact: true });
  await expect(trace.locator(".ts-status b").nth(1)).toHaveText("0");
  await button("Data").click();
  await button("Start").click();
  await expect(trace.locator("tr[data-round]").nth(1)).toBeVisible();
  await (await menu(page, 3)).hover();
  const target = page.getByRole("menuitem", { name: /Trace 1.*2\/32/ });
  await target.click();
  await expect(channels).toHaveText(["Normal_01", "Normal_02", "Normal_03"]);
  await expect(trace.locator(".ts-channel").last().locator(".ts-value span").last()).toHaveText(/^\d+$/);
  await button("Pause").click();
  await expect(trace.locator(".ts-state")).toHaveText("Paused");
  // 数据列表跟随最新轮次并虚拟滚动，回到顶部后才能核对首轮。
  await trace.locator(".ts-readings").evaluate((list) => list.scrollTo(0, 0));
  await expect(trace.locator("tr[data-round='1'] td").last()).toHaveText("--");
  const count = await trace.locator(".ts-status b").nth(1).innerText();
  await (await menu(page, 4)).hover();
  await page.getByRole("menuitem", { name: /Trace 1.*3\/32/ }).click();
  await expect(channels).toHaveCount(4);
  await expect(trace.locator(".ts-state")).toHaveText("Paused");
  await expect(trace.locator(".ts-status b").nth(1)).toHaveText(count);
  await waitForAutosave(page);
  await (await menu(page, 4)).hover();
  await expect(page.getByRole("menuitem", { name: /Trace 1.*Already added/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(channels).toHaveCount(4);
  await expect(trace.locator(".ts-status b").nth(1)).toHaveText("0");
});

test("Offline row menu reopens a saved configuration and excludes other sheets", async ({ page }) => {
  await page.goto(new URL(traceUrl).origin);
  const settings = page.getByRole("dialog", { name: "Connection Settings" });
  await settings.getByRole("button", { name: "Cancel" }).click();
  await expect(settings).toBeHidden();
  await expect(page.locator(".ant-layout-header")).toContainText("Offline");
  await expect(await menu(page, 1)).toBeDisabled();
  await page.keyboard.press("Escape");
  await address(page, 1);
  await address(page, 2);
  await grip(page, 1).check();
  await grip(page, 3).check();
  await (await menu(page, 1)).click();
  await expect(page.getByText(/Skipped 1 .*0 duplicate, 1 unsupported/)).toBeVisible();
  const trace = page.getByRole("dialog", { name: "Trace 1", exact: true });
  await trace.getByRole("button", { name: "Close", exact: true }).click();
  await expect(trace).toBeHidden();
  await (await menu(page, 2)).hover();
  await page.getByRole("menuitem", { name: /Trace 1.*Closed.*1\/32/ }).click();
  await expect(trace.locator(".ts-channel strong")).toHaveText(["R1", "R2"]);
  await expect(page.locator(".ant-layout-header")).toContainText("Offline");
  await trace.getByRole("button", { name: "Close", exact: true }).click();
  await addHoldingTable(page);
  await address(page, 1);
  await (await menu(page, 1)).click();
  await expect(page.getByRole("dialog", { name: "Trace 2", exact: true }).locator(".ts-channel")).toHaveCount(
    1,
  );
});

test.describe("中文窄屏行菜单", () => {
  test.use({ locale: "zh-CN", colorScheme: "dark", viewport: { width: 390, height: 844 } });
  test("通过键盘从子菜单新建第二个窗口", async ({ page }) => {
    await page.goto(traceUrl);
    await expect(page.locator(".ant-layout-header")).toContainText("已连接");
    await (await menu(page, 1)).click();
    const trace = page.getByRole("dialog", { name: "数据追踪 1", exact: true });
    await trace.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(trace).toBeHidden();
    const add = await menu(page, 2);
    await add.focus();
    await page.keyboard.press("ArrowRight");
    const create = page.getByRole("menuitem", { name: "新建数据追踪", exact: true });
    await expect(create).toBeInViewport({ ratio: 0.95 });
    await expect(create).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "数据追踪 2", exact: true })).toBeVisible();
  });
});

test("An armed trigger locks only its own target", async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 950 });
  await page.goto(traceUrl);
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  await (await menu(page, 1)).click();
  const trace = page.getByRole("dialog", { name: "Trace 1", exact: true });
  const trigger = trace.getByRole("button", { name: "Trigger capture", exact: true });
  await trigger.click();
  await page.locator(".tt-cards").getByLabel("Threshold").fill("100000");
  await page.getByRole("button", { name: "Start and arm", exact: true }).click();
  await expect(trigger).toHaveAttribute("aria-pressed", "true");
  await (await menu(page, 2)).hover();
  await expect(page.getByRole("menuitem", { name: /Trace 1.*Disarm the trigger first/ })).toBeDisabled();
  await page.getByRole("menuitem", { name: "New Trace", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Trace 2", exact: true }).locator(".ts-channel strong"),
  ).toHaveText("Normal_02");
  await expect(trace.locator(".ts-channel")).toHaveCount(1);
});
