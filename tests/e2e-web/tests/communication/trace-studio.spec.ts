import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { createTraceForCurrentTable, traceUrl } from "./trace-fixture";

async function open(page: Page, names = ["Phase A", "Phase B", "Phase C"]) {
  await page.goto(traceUrl);
  await expect(page.locator(".ant-layout-header")).toContainText(/Online|已连接/, {
    timeout: 15000,
  });
  const rows = page.locator(".register-table-tabs .ant-tabs-content-active .ant-table-tbody [data-row-key]");
  for (const [index, name] of names.entries()) {
    const editor = rows.nth(index).locator('[data-register-cell="name"]');
    await expect(async () => {
      if ((await editor.getAttribute("role")) === "button") await editor.click();
      await expect(editor).toHaveJSProperty("tagName", "INPUT", { timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await editor.fill(name);
    await editor.press("Enter");
  }
  await createTraceForCurrentTable(page);
  const studio = page.locator(".ts-window").last();
  await expect(studio).toBeVisible();
  return studio;
}
async function simulateSignals(page: Page) {
  await page.evaluate(() => {
    const mock = (
      window as unknown as {
        __mamepMock: { setRegister: (address: number, value: number) => void };
      }
    ).__mamepMock;
    const start = performance.now();
    function update() {
      const time = (performance.now() - start) / 1000;
      for (let i = 0; i < 3; i++)
        mock.setRegister(
          i,
          Math.round(220 + 36 * Math.sin(5 * time + i * 2.094) + 5 * Math.sin(12 * time + i)),
        );
      if (time < 30) requestAnimationFrame(update);
    }
    update();
  });
}
async function screenshot(page: Page, name: string) {
  if (process.env.TRACE_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.TRACE_SCREENSHOTS, name + ".png"),
      animations: "disabled",
    });
}
test("Trace settings keep keyboard entry, step limits and linked trigger percentages", async ({ page }) => {
  const studio = await open(page, []);
  await studio.getByRole("button", { name: "Sampling settings", exact: true }).click();
  const modal = page.locator(".ts-modal");
  const interval = modal.getByRole("spinbutton", { name: "Interval (ms)" });
  const steps = modal.locator(".ts-number").filter({
    has: page.getByRole("spinbutton", { name: "Interval (ms)" }),
  });
  const stepper = steps.locator(".ts-stepper");
  const tint = () => stepper.evaluate((el) => getComputedStyle(el).backgroundColor);
  const lightTint = await tint();
  expect(lightTint).not.toBe("rgba(0, 0, 0, 0)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(tint).not.toBe(lightTint);
  await interval.fill("1");
  await expect(steps.getByRole("button", { name: "Decrease" })).toBeDisabled();
  await steps.getByRole("button", { name: "Increase" }).press("Enter");
  await expect(interval).toHaveValue("2");
  await interval.press("ArrowDown");
  await expect(interval).toHaveValue("1");
  await interval.fill("60000");
  await expect(steps.getByRole("button", { name: "Increase" })).toBeDisabled();
  const mode = modal.getByRole("combobox", { name: "Capture mode" });
  await mode.click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(mode).toHaveValue("single");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(studio.getByRole("spinbutton", { name: "Interval" })).toHaveValue("100");

  await studio.getByRole("button", { name: "Trigger capture", exact: true }).click();
  await modal.getByRole("button", { name: "Buffer %" }).click();
  const before = modal.locator(".ts-number-field").filter({ hasText: "Before" });
  await before.getByRole("button", { name: "Increase" }).click();
  await expect(modal.getByLabel("Before", { exact: true })).toHaveValue("31");
  await expect(modal.getByLabel("After", { exact: true })).toHaveValue("69");
  await page.setViewportSize({ width: 360, height: 740 });
  const form = modal.locator(".tt-cards");
  await expect.poll(() => form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("Trigger steppers preserve fractions and clamp hysteresis at zero", async ({ page }) => {
  const studio = await open(page, []);
  await studio.getByRole("button", { name: "Trigger capture", exact: true }).click();
  const form = page.locator(".tt-cards");
  const input = (name: string) => form.getByRole("spinbutton", { name, exact: true });
  const step = (field: string, name: string) =>
    form.getByRole("button", { name, exact: true }).and(form.locator(`[aria-description="${field}"]`));
  const threshold = input("Threshold");
  const hysteresis = input("Hysteresis");
  await threshold.fill("-0.25");
  await step("Threshold", "Increase").click();
  await expect(threshold).toHaveValue("0.75");
  await step("Threshold", "Decrease").click();
  await expect(threshold).toHaveValue("-0.25");
  await hysteresis.fill("0.5");
  const decrease = step("Hysteresis", "Decrease");
  await decrease.click();
  await expect(hysteresis).toHaveValue("0");
  await expect(decrease).toBeDisabled();
  await expect(threshold).toHaveValue("-0.25");
});

test("Multi-channel sampling shares live, frozen and split data", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const studio = await open(page);
  const button = (name: string) => studio.getByRole("button", { name, exact: true });
  await button("Add channels").first().click();
  const choices = page.locator(".ts-choices");
  for (const name of ["Phase A", "Phase B", "Phase C"])
    await choices.getByText(name, { exact: true }).click();
  await choices.evaluate((el) => {
    el.scrollTop = 0;
  });
  await screenshot(page, "channels");
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await expect(studio.locator(".ts-channel")).toHaveCount(3);
  const interval = studio.getByRole("spinbutton", { name: "Interval" });
  await interval.fill("40");
  await interval.press("Enter");
  await button("Sampling settings").click();
  await expect(page.locator(".ts-dialog input[type=number]").first()).toHaveValue("40");
  await page.locator(".ts-budget summary").last().click();
  await expect(page.locator(".ts-budget").last().locator("input").first()).toHaveValue("128");
  await screenshot(page, "settings");
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await simulateSignals(page);
  await button("Start").click();
  const total = () =>
    studio
      .locator(".ts-status b")
      .nth(1)
      .innerText()
      .then((v) => Number(v.replaceAll(",", "")));
  await expect.poll(total, { timeout: 15000 }).toBeGreaterThan(100);
  await expect(studio.locator("[data-signal] path")).toHaveCount(3);
  await screenshot(page, "waveform");
  await button("Data").click();
  await expect(studio.locator("tbody tr[data-round]").last().locator("td").nth(2)).toHaveText(/^\d+$/);
  await screenshot(page, "data");
  await studio.locator(".ts-readings").hover();
  await page.mouse.wheel(0, -160);
  await expect(button("Live")).toBeVisible();
  await button("Live").click();
  await button("Split").click();
  await button("Freeze").click();
  for (const selector of [".ts-channel", ".ts-chart", ".ts-readings", ".ts-segments"]) {
    const radius = await studio
      .locator(selector)
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
    expect(radius).toBeGreaterThanOrEqual(12);
  }
  const frozen = await studio.locator("tbody tr[data-round]").last().innerText();
  const before = await total();
  await expect.poll(total).toBeGreaterThan(before + 3);
  expect(await studio.locator("tbody tr[data-round]").last().innerText()).toBe(frozen);
  await studio.locator("tbody tr[data-round]").nth(4).click();
  await expect(studio.locator("tbody tr[aria-selected=true]")).toHaveCount(1);
  await expect(studio.locator(".ts-plot text").filter({ hasText: /^A #/ })).toHaveCount(1);
  await screenshot(page, "split");
  await button("Live").click();
  await button("Pause").click();
  const paused = await total();
  await button("Waveform").click();
  await button("Split").click();
  expect(await total()).toBe(paused);
  await button("Resume").click();
  await expect.poll(total).toBeGreaterThan(paused + 2);
  await page.emulateMedia({ colorScheme: "dark" });
  await button("Maximize").click();
  await expect(studio).toHaveAttribute("data-max", "true");
  await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", "dark");
  await expect(studio.locator(".ts-title")).toHaveCSS("height", "52px");
  await expect(studio.locator(".ts-status")).toHaveCSS("height", "40px");
  await expect(studio.locator(".ts-title .ts-toolbar")).toBeVisible();
  await expect(studio.locator(".ts-status .ts-tools")).toBeVisible();
  await expect(studio.locator(".ts-main .ts-tools")).toHaveCount(0);
  await screenshot(page, "maximized");
  await button("Restore").click();
  await page.setViewportSize({ width: 430, height: 760 });
  await expect(studio.locator(".ts-aside")).toHaveCount(0);
  await expect(button("Freeze")).toBeVisible();
  await screenshot(page, "compact");
  expect(
    await studio.locator(".ts-toolbar").evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  for (const width of [320, 366, 390, 580, 680, 690, 780, 920, 960, 1040]) {
    await page.setViewportSize({ width, height: 760 });
    await expect
      .poll(() => studio.locator(".ts-title, .ts-toolbar, .ts-status, .ts-summary").evaluateAll(
        (bars) => bars.map((el) => el.scrollWidth - el.clientWidth),
      ))
      .toEqual([0, 0, 0, 0]);
    await expect(studio.locator(".ts-title")).toHaveCSS("height", "52px");
    await expect(studio.locator(".ts-status")).toHaveCSS("height", "40px");
    await expect(button("Freeze")).toBeVisible();
  }
  await button("Stop").click();
  await button("Close").click();
  await page.locator(".ant-modal-footer .ant-btn-dangerous").click();
  await expect(studio).toBeHidden();
  expect(errors).toEqual([]);
});

test("A failed block leaves the other channel intact and fixed length stops", async ({ page }, info) => {
  const studio = await open(page);
  await studio.getByRole("button", { name: "Add channels" }).first().click();
  const choices = page.locator(".ts-choices");
  await choices.getByText("Phase A").click();
  await choices.locator("label").filter({ hasText: "WriteOnly" }).first().click();
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await studio.getByRole("button", { name: "Sampling settings" }).click();
  const mode = page.locator(".ts-dialog select").first();
  if (await mode.evaluate(() => CSS.supports("appearance", "base-select"))) {
    await expect(mode).toHaveCSS("appearance", "base-select");
    expect(await mode.evaluate((el) => getComputedStyle(el, "::picker(select)").borderRadius)).toBe("16px");
    await expect(mode.locator("option:checked")).toHaveCSS("border-radius", "11px");
    await expect(mode.locator("option:checked")).toHaveCSS("font-weight", "600");
    await mode.click();
    await expect(mode.locator("option:checked")).toBeVisible();
    await page.screenshot({ path: info.outputPath("trace-mode.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(mode).toBeVisible();
    await expect(page.locator(".ts-dialog select:open")).toHaveCount(0);
    await mode.click();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  } else {
    await mode.selectOption("single");
  }
  await expect(mode).toHaveValue("single");
  await page.locator(".ts-dialog input[type=number]").nth(1).fill("4");
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await studio.getByRole("button", { name: "Data", exact: true }).click();
  await studio.getByRole("button", { name: "Start" }).click();
  await expect(studio.locator(".ts-state")).toHaveText("Stopped");
  const rows = studio.locator("tr[data-round]");
  await expect(rows).toHaveCount(4);
  await expect(rows.first().locator("td").nth(2)).toHaveText(/^\d+$/);
  await expect(rows.first().locator("td").nth(3)).toHaveText("--");
  await screenshot(page, "partial-failure");
});

test("Two windows on the same row can pause independently", async ({ page }) => {
  await open(page);
  const first = page.getByRole("dialog", { name: "Trace 1", exact: true });
  const second = page.getByRole("dialog", { name: "Trace 2", exact: true });
  async function start(studio: typeof first) {
    await studio.getByRole("button", { name: "Add channels" }).first().click();
    await page.locator(".ts-choices").getByText("Phase A", { exact: true }).click();
    await page.locator(".ant-modal-footer .ant-btn-primary").click();
    await studio.getByRole("button", { name: "Start" }).click();
    await expect(studio.locator("[data-signal] path")).toHaveCount(1);
  }
  await start(first);
  const title = first.locator(".ts-title");
  await title.hover({ position: { x: 120, y: 18 } });
  await page.mouse.down();
  await page.mouse.move(450, 300, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await title.boundingBox())?.y).toBeGreaterThan(240);
  await createTraceForCurrentTable(page);
  await start(second);
  await second.getByRole("button", { name: "Pause" }).click();
  const count = (studio: typeof first) => studio.locator(".ts-status b").nth(1).innerText().then(Number);
  const paused = await count(second);
  const running = await count(first);
  await expect.poll(() => count(first)).toBeGreaterThan(running + 3);
  expect(await count(second)).toEqual(paused);
  await expect(first.locator(".ts-state")).toHaveText("Sampling");
});

test.describe("Chinese Trace controls", () => {
  test.use({ locale: "zh-CN", colorScheme: "light" });
  test("Display menu titles use the regular menu text in both themes", async ({ page }) => {
    const studio = await open(page, []);
    await studio.getByRole("button", { name: "添加通道" }).first().click();
    await page.locator(".ts-choices input").first().check();
    await page.locator(".ant-modal-footer .ant-btn-primary").click();
    const display = studio.getByRole("button", { name: "显示", exact: true });
    const menu = page.locator(".ts-display-menu");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", colorScheme);
      await display.click();
      await expect(menu).toBeVisible();
      const regular = await menu.getByText("坐标轴与列表").evaluate((el) => getComputedStyle(el).color);
      for (const label of ["时间轴", "数值显示"]) {
        await expect(menu.getByText(label)).toHaveCSS("color", regular);
      }
      await screenshot(page, "display-" + colorScheme);
      await menu.getByText("时间轴").hover();
      await expect(page.locator(".ant-dropdown-menu-item-selected:visible")).toHaveCount(1);
      await display.click();
      await expect(menu).toBeHidden();
    }
  });
  test("All interval presets stay available after editing and share sampling settings", async ({ page }) => {
    const studio = await open(page, []);
    const interval = studio.getByRole("spinbutton", { name: "采样周期" });
    const presets = studio.getByRole("button", { name: "选择预设周期" });
    const grid = studio.locator(".ts-presets");
    await interval.fill("20");
    await presets.click();
    await expect(grid.getByRole("button")).toHaveCount(12);
    await expect(grid.getByRole("button", { pressed: true })).toHaveText("20 ms");
    await expect(grid.getByRole("button", { pressed: true })).toBeFocused();
    await screenshot(page, "intervals");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(interval).toHaveValue("200");
    await expect(presets).toBeFocused();
    await interval.fill("60001");
    await interval.press("Enter");
    await expect(interval).toHaveValue("200");
    await interval.fill("37");
    await interval.press("Enter");
    await presets.press("Enter");
    await expect(grid.getByRole("button", { pressed: true })).toHaveCount(0);
    await expect(grid.locator("strong")).toContainText("37 ms");
    await page.keyboard.press("Escape");
    await expect(grid).toBeHidden();
    await expect(interval).toHaveValue("37");
    await page.setViewportSize({ width: 320, height: 640 });
    await studio.evaluate((el) => {
      el.style.fontSize = "20px";
    });
    await presets.click();
    const minute = grid.getByRole("button", { name: "60 s", exact: true });
    await expect(minute).toBeInViewport({ ratio: 1 });
    await screenshot(page, "intervals-compact");
    await minute.click();
    await expect(interval).toHaveValue("60000");
    await studio.getByRole("button", { name: "采样设置" }).click();
    const setting = page.locator(".ts-modal").getByRole("spinbutton", { name: "采样周期 (ms)" });
    await expect(setting).toHaveValue("60000");
  });
  test("Adds channels during sampling and keeps prior rows empty for the new channel", async ({ page }) => {
    const studio = await open(page, ["A 相电压", "B 相电压", "C 相电压"]);
    const button = (name: string) => studio.getByRole("button", { name, exact: true }).first();
    const add = async (names: string[]) => {
      await button("添加通道").click();
      for (const name of names) await page.locator(".ts-choices").getByText(name, { exact: true }).click();
      await page.locator(".ant-modal-footer .ant-btn-primary").click();
    };
    await add(["A 相电压", "B 相电压"]);
    await button("分屏").click();
    const period = studio.getByRole("spinbutton", { name: "采样周期" });
    await period.fill("50");
    await period.press("Enter");
    await simulateSignals(page);
    await button("开始").click();
    await expect(studio.locator("tr[data-round='5']")).toBeVisible();
    await button("冻结").click();
    await add(["C 相电压"]);
    await expect(studio.locator("tr[data-round='5'] td").last()).toHaveText("--");
    await button("返回实时").click();
    await expect(studio.locator("tr[data-round] td").last()).toHaveText(/^\d+$/);
    await expect
      .poll(async () => Number(await studio.locator(".ts-status b").nth(1).innerText()), {
        timeout: 15000,
      })
      .toBeGreaterThan(100);
    await expect(studio.locator("[data-signal] path")).toHaveCount(3);
    await screenshot(page, "zh-split");
    await button("波形").click();
    const plot = studio.locator(".ts-plot");
    await plot.hover();
    await page.mouse.wheel(0, -100);
    await expect(button("冻结")).toBeVisible();
    await page.mouse.down();
    await page.mouse.move(980, 400, { steps: 8 });
    await page.mouse.up();
    await expect(button("返回实时")).toBeVisible();
    await plot.click();
    await button("分屏").click();
    await expect(studio.locator("tr[aria-selected=true]")).toHaveCount(1);
    await expect(studio.locator("tr[aria-selected=true]")).toBeInViewport();
    await screenshot(page, "zh-selection");
  });
});

test("Compact Trace keeps sampling, analysis, status and file operations reachable", async ({ page }) => {
  const studio = await open(page, []);
  const title = studio.locator(".ts-title");
  const footer = studio.locator(".ts-status");
  const top = (name: string) => title.getByRole("button", { name, exact: true });
  const bottom = (name: string) => footer.getByRole("button", { name, exact: true });
  const initial = await studio.boundingBox();
  const interval = title.getByRole("spinbutton", { name: "Interval" });
  await interval.dblclick();
  await interval.fill("20");
  await interval.press("Enter");
  expect(await studio.boundingBox()).toEqual(initial);
  await expect(studio).toHaveAttribute("data-max", "false");
  await studio.getByRole("button", { name: "Add channels" }).first().click();
  await page.locator(".ts-choices input").first().check();
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await top("Start").click();
  await expect(bottom("Freeze")).toBeEnabled();
  await bottom("Channels").click();
  await expect(studio.locator(".ts-aside")).toHaveCount(0);
  await bottom("Channels").click();
  await expect(studio.locator(".ts-aside")).toBeVisible();
  await bottom("Channels").click();
  await page.setViewportSize({ width: 390, height: 760 });
  await top("More").click();
  await top("Split").click();
  await expect(top("More")).toHaveAttribute("aria-expanded", "false");
  await expect(studio.locator(".ts-readings")).toBeVisible();
  await bottom("Freeze").click();
  await expect(footer.locator(".ts-state")).toHaveText("Sampling");
  await expect(footer.locator(".ts-frozen")).toBeVisible();
  await bottom("Analysis").click();
  await bottom("Statistics").click();
  await expect(studio.locator(".ts-analysis")).toBeVisible();
  await expect(bottom("Analysis")).toHaveAttribute("aria-expanded", "false");
  const details = bottom("Status details");
  await expect(footer.locator("button .ts-state")).toHaveCount(0);
  await details.click();
  await expect(footer.locator(".ts-memory")).toBeInViewport({ ratio: 1 });
  await expect(footer.locator(".ts-points")).toBeVisible();
  await page.keyboard.press("Escape");
  await bottom("Live").click();
  await top("Pause").click();
  await expect(footer.locator(".ts-state")).toHaveText("Paused");
  await details.press("Enter");
  await expect(footer.locator(".ts-message-detail")).toContainText("Resume");
  await expect(top("Resume")).toBeEnabled();
  await screenshot(page, "paused-details");
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();
  await expect(footer.locator(".ts-state")).toHaveText("Paused");
  await top("More").click();
  await top("Trigger capture").click();
  await expect(page.locator(".tt-cards")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".tt-cards")).toBeHidden();
  await top("More").click();
  await top("File").click();
  await page.getByRole("menuitem", { name: "Open history" }).click();
  await expect(page.locator(".ts-modal input[type=file]")).toHaveCount(1);
});

test("Large Trace text leaves the controls separate and keyboard accessible", async ({ page }) => {
  const studio = await open(page, []);
  await studio.evaluate((el) => {
    el.style.fontSize = "20px";
    const title = el.querySelector(".ts-title > strong");
    if (title) title.textContent = "Sampling profile with a very long title";
  });
  const title = studio.locator(".ts-title");
  for (const width of [1040, 780, 580, 430, 390, 366, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await expect.poll(() => title.evaluate((bar) => {
      const bounds = bar.getBoundingClientRect();
      let right = bounds.left;
      for (const child of bar.querySelectorAll("strong,.ts-mark,.ts-sheet,button,.ts-interval")) {
        const rect = child.getBoundingClientRect();
        if (!rect.width) continue;
        if (rect.left < right - 0.5 || rect.right > bounds.right || rect.bottom > bounds.bottom) return false;
        right = rect.right;
      }
      return true;
    }), { message: "No overlaps at width " + width }).toBe(true);
  }
  const more = title.getByRole("button", { name: "More", exact: true });
  await more.press("Enter");
  await page.keyboard.press("Tab");
  await expect(title.getByRole("button", { name: "Trigger capture" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
});
