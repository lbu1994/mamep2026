import { expect, type Locator } from "@playwright/test";
import { dismissConnectionSettings } from "../helpers/app";
import {
  action, newTrace, openHistory, openTraceMenu, sampleRows, startWaves, test, toolbarAction, total,
} from "../helpers/trace";

async function zoomAndPan(studio: Locator) {
  const page = studio.page();
  const plot = studio.locator(".ts-plot").first();
  const path = plot.locator("[data-signal] path").first();
  await expect(path).toHaveAttribute("d", /L/);
  const initial = await path.getAttribute("d");
  await plot.hover();
  await page.mouse.wheel(0, -160);
  await expect.poll(() => path.getAttribute("d")).not.toBe(initial);
  const zoomed = await path.getAttribute("d");
  const box = await plot.boundingBox();
  if (!box) throw new Error("缺少可拖动的波形区");
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const fraction of [0.46, 0.53, 0.61, 0.7]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: fraction === 0.46 ? "touchStart" : "touchMove",
        touchPoints: [{ x: box.x + box.width * fraction, y: box.y + box.height / 2 }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach();
  }
  await expect.poll(() => path.getAttribute("d")).not.toBe(zoomed);
  await expect(path).toHaveAttribute("d", /L/);
}

test("Trace 离线 CSV 预览、波形缩放、触摸平移和游标联动", async ({ phone }) => {
  await dismissConnectionSettings(phone);
  const studio = await newTrace(phone);
  const csv = ["Ramp,Inverse", ...Array.from({ length: 100 }, (_, i) => i + "," + (99 - i))];
  const offline = await openHistory(studio, [{ name: "ramp.csv", buffer: Buffer.from(csv.join("\r\n")) }]);
  await expect(offline.locator(".ts-status b").first()).toHaveText("100");
  await expect(offline.locator("[data-signal] path")).toHaveCount(2);
  await zoomAndPan(offline);
  await toolbarAction(offline, "Split");
  const row = sampleRows(offline).nth(2);
  await row.click();
  await expect(offline.locator('tr[aria-selected="true"]')).toHaveCount(1);
  await expect(offline.locator(".ts-plot text").filter({ hasText: /^A #/ })).toBeVisible();
});

test.describe("ESP32 Trace", () => {
  test.skip(process.env.MAMEP_ANDROID_TRACE_RTU !== "1", "需要 USB 连接 ESP32 只读波形站 200");

  test("四路实时波形、冻结、暂停、恢复和停止", async ({ phone }) => {
    const studio = await startWaves(phone);
    await toolbarAction(studio, "Recording");
    const modal = phone.locator(".ts-modal .ant-modal:visible");
    await expect(modal).toContainText("This host cannot check free space");
    await expect(action(modal, "Start recording")).toHaveCount(0);
    await action(modal, "Cancel").click();
    await action(studio, "Freeze").click();
    await expect(studio.locator(".ts-frozen")).toBeVisible();
    const last = sampleRows(studio).last();
    const snapshot = await last.innerText();
    const frozen = await total(studio);
    await expect.poll(() => total(studio)).toBeGreaterThan(frozen + 5);
    expect(await last.innerText()).toBe(snapshot);
    await action(studio, "Live").click();
    await expect(last).not.toHaveText(snapshot);
    await action(studio, "Pause").click();
    await expect(studio.locator(".ts-state")).toHaveText("Paused");
    const paused = await total(studio);
    await toolbarAction(studio, "Waveform");
    await zoomAndPan(studio);
    expect(await total(studio)).toBe(paused);
    await action(studio, "Resume").click();
    await expect.poll(() => total(studio)).toBeGreaterThan(paused + 3);
    await action(studio, "Stop").click();
    await expect(studio.locator(".ts-state")).toHaveText("Stopped");
  });

  test("方波上升沿触发，自动停止并离线核对前后各 8 点", async ({ phone }) => {
    const studio = await startWaves(phone);
    const form = await openTraceMenu(studio, "Trigger capture");
    await form.getByLabel("Trigger source").selectOption({ label: "Square" });
    await form.getByLabel("Condition", { exact: true }).selectOption({ label: "Rising" });
    await form.getByLabel("Threshold", { exact: true }).fill("0");
    for (const label of ["Before", "After"]) await form.getByLabel(label, { exact: true }).fill("8");
    await action(form, "Arm trigger").click();
    await expect(studio.locator(".ts-state")).toHaveText("Stopped", { timeout: 15_000 });
    const panel = studio.locator(".tt-panel");
    await expect(panel).toContainText("Complete");
    const point = Number((await panel.locator(".tt-stamp").first().innerText()).match(/#(\d+)/)?.[1]);
    expect(point).toBeGreaterThan(8);
    await expect(panel).toContainText(`#${point - 8} – #${point + 8}`);
    await action(panel, "Open event").click();
    const offline = phone.locator(".ts-window").nth(1);
    await expect(offline.locator(".ts-state")).toHaveText("Offline analysis");
    await expect(offline.locator(".ts-status b").first()).toHaveText("17");
    await toolbarAction(offline, "Data");
    const square = (n: number) => offline.locator(`tr[data-round="${n}"] td`).nth(3);
    await expect(square(point - 1)).toHaveText("-32768");
    await expect(square(point)).toHaveText("32767");
  });
});
