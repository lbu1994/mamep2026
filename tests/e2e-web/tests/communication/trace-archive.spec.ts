import { test, expect, waitForModalSettled, type Page } from "../helpers/test";

import { join } from "node:path";
import { readFile } from "node:fs/promises";

import { createTraceForCurrentTable, shot, start, traceUrl } from "./trace-fixture";
test.use({ locale: "zh-CN" });
async function historyAction(page: Page, name: "读取预览" | "打开分析窗口") {
  const dialog = page.getByRole("dialog", { name: "打开历史", exact: true });
  await waitForModalSettled(dialog);
  // 加载结束后，正在退场的图标仍可能将 loading 加入按钮的无障碍名称。
  const button = dialog.getByRole("button").filter({ hasText: new RegExp(`^${name}$`) });
  await expect(button).not.toHaveClass(/\bant-btn-loading\b/);
  await button.click();
}

async function download(page: Page, ext: string) {
  const done = page.waitForEvent("download");
  await page.locator(".ant-modal-footer .ts-download").click();
  const file = await done;
  expect(file.suggestedFilename()).toMatch(new RegExp(ext + "$"));
  if (process.env.TRACE_SCREENSHOTS)
    await file.saveAs(join(process.env.TRACE_SCREENSHOTS, file.suggestedFilename()));
  const data = await readFile(await file.path());
  await page.locator(".ant-modal-close").last().click();
  await expect(page.locator(".ant-modal:visible")).toHaveCount(0);
  return { name: file.suggestedFilename(), mimeType: "application/octet-stream", buffer: data };
}
test("New samples, frozen matches, archive, relink, and interrupted tail", async ({ page }) => {
  test.setTimeout(110000);
  const { studio, button } = await start(page);
  await button("持续记录").click();
  await expect(page.getByText(/此宿主无法检查/)).toBeVisible();
  await shot(page, "record-settings");
  await page.locator(".ant-modal-close").click();
  await button("查找与监测").click();
  await studio.getByLabel("比较值").fill("242");
  await button("实时监测").click();
  await expect(studio.locator(".th-results strong")).toHaveText(/· [2-9]/, { timeout: 10000 });
  await expect(studio.locator(".ts-frozen")).toHaveCount(0);
  await shot(page, "live-monitor");
  await button("停止监测").click();
  await button("查找").click();
  await expect(studio.locator(".ts-frozen")).toBeVisible();
  await button("下一项").click();
  await shot(page, "matches");
  await button("另存为历史").click();
  const source = await download(page, "mtrace");
  await button("打开历史").click();
  const input = page.locator(".ant-modal input[type=file]");
  await input.setInputFiles(source);
  await historyAction(page, "读取预览");
  await historyAction(page, "打开分析窗口");
  const offline = page.locator(".ts-window").last();
  const action = (name: string) => offline.getByRole("button", { name, exact: true }).first();
  await expect(offline.locator(".ts-state")).toHaveText("离线分析");
  await expect(action("开始")).toHaveCount(0);
  await page.emulateMedia({ colorScheme: "dark" });
  await action("分屏").click();
  await action("游标测量").click();
  await expect(offline.locator(".ts-readings tr[data-round]").first()).toBeVisible();
  await shot(page, "offline-dark");
  await action("保存分析视图").click();
  const view = await download(page, "mview");
  expect(JSON.parse(view.buffer.toString())).not.toHaveProperty("rows");
  await action("打开历史").click();
  await input.setInputFiles([
    view,
    { ...source, name: "relocated.mtrace", buffer: source.buffer.subarray(0, source.buffer.length - 15) },
  ]);
  await historyAction(page, "读取预览");
  await expect(page.locator(".ant-modal")).toContainText("记录不完整");
  await shot(page, "recover");
  await historyAction(page, "打开分析窗口");
  await expect(page.locator(".ts-window")).toHaveCount(3);
  await offline.press("Control+g");
  await offline.getByLabel("目标位置").fill("5");
  await offline.locator(".th-find form").getByRole("button", { name: "跳转", exact: true }).click();
  await expect(offline.locator('tr[aria-selected="true"]')).toHaveAttribute("data-round", "5");
  await offline.press("Control+f");
  await expect(offline.getByLabel("比较值")).toBeVisible();
  await page.setViewportSize({ width: 430, height: 800 });
  await expect(offline.locator(".ts-aside")).toHaveCount(0);
  await shot(page, "compact-search");
});
test("Preview third-party CSV time errors and map channels after column 32", async ({ page }) => {
  await page.goto(traceUrl);
  await createTraceForCurrentTable(page);
  const trace = page.locator(".ts-window").first();
  await trace.getByRole("button", { name: "打开历史" }).click();
  const csv = [
    "Time," + Array.from({ length: 34 }, (_, i) => "CH" + (i + 1)).join(","),
    ...[20, 10, 10, 40, 50].map(
      (n) => n + "," + Array.from({ length: 34 }, (_, i) => (n === 40 && i === 1 ? "err" : n + i)).join(","),
    ),
  ].join("\r\n");
  await page
    .locator(".ant-modal input[type=file]")
    .setInputFiles({ name: "Import.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  const dialog = page.locator(".ant-modal");
  await dialog.locator("select").nth(1).selectOption("0");
  await dialog.locator(".th-columns label").last().click();
  await historyAction(page, "读取预览");
  await expect(dialog).toContainText("时间缺失");
  await shot(page, "csv-preview");
  await dialog.getByText("按时间稳定排序", { exact: false }).click();
  await historyAction(page, "读取预览");
  await expect(dialog).toContainText("异常数据");
  await historyAction(page, "打开分析窗口");
  await expect(page.locator(".ts-window").last()).toContainText("CH34");
  await page.locator(".ts-window").last().getByRole("button", { name: "打开历史" }).click();
  await expect(dialog.locator(".th-columns label").last().locator("input")).toBeChecked();
  await dialog.locator("select").nth(1).selectOption("-1");
  await dialog.locator(".th-columns label").last().click();
  await historyAction(page, "读取预览");
  await historyAction(page, "打开分析窗口");
  await expect(page.locator(".ts-window")).toHaveCount(3);
  await expect(page.locator(".ts-window").last().locator(".ts-readings")).not.toContainText("采样时间");
});
