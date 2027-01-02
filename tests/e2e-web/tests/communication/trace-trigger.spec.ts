import { test, expect } from "../helpers/test";
import { shot, start } from "./trace-fixture";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { waitForAutosave } from "../helpers/autosave";
test.use({ locale: "zh-CN" });
test("Captures A through B, auto-stops, opens offline and restores inactive rules", async ({ page }) => {
  test.setTimeout(95000);
  const { studio, button } = await start(page);
  await button("触发采样").click();
  const form = page.locator(".tt-cards");
  await form.getByLabel("阈值").fill("190");
  await form.getByRole("spinbutton", { name: "持续" }).fill("8");
  await form.getByLabel("触发后").fill("2");
  await form.getByLabel("触发前").fill("30");
  await form.getByRole("button", { name: "添加条件" }).click();
  await form.getByLabel("阈值").last().fill("185");
  await expect(form).toContainText("延长至确认点");
  await shot(page, "rules");
  await page.getByRole("button", { name: "启用触发", exact: true }).click();
  await expect(studio.locator(".ts-state")).toHaveText("已停止");
  const panel = studio.locator(".tt-panel");
  await expect(panel).toContainText("捕获完成");
  const [a, b] = await panel.locator(".tt-stamp").allTextContents();
  const point = (v?: string) => Number(v?.match(/#(\d+)/)?.[1]);
  expect(point(b) - point(a)).toBe(7);
  await expect(panel).toContainText("#" + (point(a) - 30) + " – #" + point(b));
  await expect(studio.locator(".tt-band").first()).toBeVisible();
  await waitForAutosave(page);
  await shot(page, "single");
  await button("打开捕获").click();
  const offline = page.locator(".ts-window").last();
  await expect(offline.locator(".ts-state")).toHaveText("离线分析");
  await expect(offline.locator(".tt-panel")).toContainText("B #" + point(b));
  await expect(offline.locator(".ts-status b").first()).toHaveText("38");
  await shot(page, "trigger-offline");

  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(page.locator(".ts-window")).toHaveCount(1);
  await expect(studio.locator(".ts-state")).toHaveText("已停止");
  await expect(studio.locator(".tt-panel")).toHaveCount(0);
  await button("触发采样").click();
  await expect(form.getByLabel("阈值").first()).toHaveValue("190");
  await expect(form.getByLabel("触发源")).toHaveCount(2);
});
test("Writes independent overlapping events during display freeze and recovers a failed target", async ({
  page,
}) => {
  test.setTimeout(95000);
  const { studio, button } = await start(page);
  await page.evaluate(() => {
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => navigator.storage.getDirectory(),
    });
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await button("冻结").click();
  await button("触发采样").click();
  const form = page.locator(".tt-cards");
  await form.getByRole("button", { name: "连续触发" }).click();
  await form.getByLabel("阈值").fill("999");
  await form.getByLabel("触发前").fill("70");
  await form.getByLabel("触发后").fill("38");
  await expect(form.getByRole("checkbox")).toBeChecked();
  await page.getByRole("button", { name: "启用触发", exact: true }).click();
  await expect(studio.getByLabel("采样周期")).toBeDisabled();
  await expect(button("选择预设周期")).toBeDisabled();
  await button("强制触发").click({ timeout: 8000 });
  await button("强制触发").click({ timeout: 8000 });
  const records = studio.locator(".tt-panel article");
  await expect(records).toHaveCount(2);
  await expect(records.locator("strong")).toHaveText(["已保存", "已保存"], { timeout: 15000 });
  await expect(studio.locator(".ts-frozen")).toBeVisible();
  await expect(studio.locator(".ts-state")).toHaveText("采样中");
  await shot(page, "continuous-dark");
  const files = await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const files: { name: string; content: string }[] = [];
    for await (const [name, entry] of dir.entries())
      if (entry.kind === "file" && name.endsWith(".mtrace"))
        files.push({ name, content: await (await entry.getFile()).text() });
    return files;
  });
  expect(files).toHaveLength(2);
  const spans = files.map((f) => {
    expect(f.name).toMatch(/^(?:Trace|数据追踪)_1_\d{8}_\d{6}_\d{3}_T000[12]\.mtrace$/);
    const meta = JSON.parse(f.content.split("\n")[1] ?? "");
    expect(meta.event.forced).toBe(true);
    expect(meta.event.last - meta.event.first).toBe(108);
    return meta.event;
  });
  expect(spans[0].ordinal).not.toBe(spans[1].ordinal);
  expect(Math.max(...spans.map((s) => s.first))).toBeLessThan(Math.min(...spans.map((s) => s.last)));
  if (process.env.TRACE_SCREENSHOTS)
    for (const f of files) await writeFile(join(process.env.TRACE_SCREENSHOTS, f.name), f.content);
  await button("解除触发").click();
  await page.evaluate(() => {
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => ({
        getFileHandle: async () => {
          throw new DOMException("full", "QuotaExceededError");
        },
      }),
    });
  });
  await button("触发采样").click();
  await form.getByLabel("触发后").fill("0");
  await page.getByRole("button", { name: "启用触发", exact: true }).click();
  await button("强制触发").click({ timeout: 8000 });
  await expect(studio.locator(".tt-panel header")).toContainText("写入失败");
  await expect(button("强制触发")).toHaveCount(0);
  await expect(studio.locator(".ts-state")).toHaveText("采样中");
  await shot(page, "write-failure");
  await page.evaluate(() => {
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => navigator.storage.getDirectory(),
    });
  });
  await button("重试保存").click();
  await expect(records.locator("strong")).toHaveText(["已保存", "已保存", "已保存"]);
  await page.setViewportSize({ width: 430, height: 820 });
  await expect(studio.locator(".ts-aside")).toHaveCount(0);
  await shot(page, "trigger-compact");
});
