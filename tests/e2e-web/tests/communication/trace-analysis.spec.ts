import { test, expect, type Page } from "../helpers/test";
import type { Download } from "@playwright/test";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { waitForAutosave } from "../helpers/autosave";
import { shot, start as begin } from "./trace-fixture";
test.use({ locale: "zh-CN" });
async function start(page: Page) {
  const { studio, button } = await begin(page);
  await button("冻结").click();
  await button("游标测量").click();
  const plot = studio.locator(".ts-plot");
  const box = await plot.boundingBox();
  if (!box) throw Error("Missing plot");
  await plot.click({ position: { x: box.width * 0.76, y: 100 } });
  await plot.click({ position: { x: box.width * 0.32, y: 100 }, modifiers: ["Control"] });
  await page.mouse.move(70, 80);
  return { studio, button, plot };
}
test("Crossed cursors, inclusive statistics, frozen CSV and close protection", async ({ page }) => {
  const { studio, button, plot } = await start(page);
  const cursor = async (k: string) =>
    Number((await studio.locator(".ts-cursor.ts-" + k).innerText()).split("#")[1]);
  const a = await cursor("a"),
    before = await cursor("b");
  expect(a).toBeGreaterThan(before);
  await plot.press("ArrowRight");
  const b = await cursor("b");
  expect(b).toEqual(before + 1);
  await expect(studio.locator(".ts-measures")).toContainText(String(b - a));
  await expect(studio.locator(".ts-measurements article")).toHaveCount(3);
  await shot(page, "measurement");
  await button("统计分析").click();
  await button("游标区间").click();
  const valid = studio.locator('[data-metric="valid"]').first();
  await expect(valid).toHaveText(String(a - b + 1));
  const average = Number(await studio.locator('[data-metric="mean"]').first().innerText());
  await shot(page, "statistics");
  await page.emulateMedia({ colorScheme: "dark" });
  await button("分屏").click();
  await expect(studio.locator("tr[aria-selected=true]")).toHaveAttribute("data-round", String(b));
  await shot(page, "analysis-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await button("导出 CSV").click();
  const dialog = page.locator(".ts-export");
  await dialog.locator("select").first().selectOption("cursors");
  await dialog.locator("select").last().selectOption("both");
  await dialog.getByLabel("附带统计文件").check();
  await shot(page, "export");
  const downloads: Download[] = [];
  page.on("download", (d) => downloads.push(d));
  await page.locator(".ant-modal-footer .ts-download").click();
  await expect.poll(() => downloads.length).toBe(4);
  const read = async (suffix: string) => {
    const download = downloads.find((d) => d.suggestedFilename().endsWith(suffix));
    if (!download) throw Error("Missing file " + suffix);
    if (process.env.TRACE_SCREENSHOTS)
      await download.saveAs(join(process.env.TRACE_SCREENSHOTS, download.suggestedFilename()));
    return readFile(await download.path(), "utf8");
  };
  const meta = JSON.parse(await read(".json"));
  expect(meta.first).toEqual(b);
  expect(meta.last).toEqual(a);
  const csv = await read(meta.fileId + ".csv");
  expect(csv.startsWith("\ufeffNo,Timestamp,Elapsed_ms,A 相电压_Raw,A 相电压")).toBe(true);
  const rows = csv
    .trim()
    .split("\r\n")
    .slice(1)
    .map((row) => row.split(","));
  expect(rows.length).toBe(a - b + 1);
  const mean = rows.reduce((sum, row) => sum + Number(row[4]), 0) / rows.length;
  expect(average).toBeCloseTo(mean, 5);
  expect(Number(rows[0]?.[3])).toBe(Number(rows[0]?.[4]));
  expect(await read(".events.csv")).toContain("EventType");
  expect(Number((await read(".statistics.csv")).split("\r\n")[1]?.split(",")[7])).toBeCloseTo(mean, 8);
  await page.locator(".ant-modal-close").click();
  await button("关闭").click();
  await expect(page.locator(".ant-modal-title")).toContainText("丢弃未保存");
  await shot(page, "protect");
  await page.locator(".ant-modal-close").click();
  await expect(studio.locator(".ts-state")).toHaveText("采样中");
});
test("Plot groups align both markers, share one timeline and keep axis visibility independent", async ({
  page,
}) => {
  const { studio, button } = await start(page);
  await button("最大化").click();
  async function assign(channel: string, name: string) {
    await studio.locator(".ts-channel").filter({ hasText: channel }).locator(".ts-value").click();
    await page.locator(".ts-dialog").getByRole("spinbutton", { name, exact: true }).fill("2");
    await page.locator(".ant-modal-footer .ant-btn-primary").click();
    await expect(page.locator(".ts-dialog")).toHaveCount(0);
  }
  await assign("B 相电压", "纵轴编号");
  await assign("C 相电压", "绘图区");
  await expect(studio.locator(".ts-plot")).toHaveCount(2);
  await expect(studio.locator(".ts-timeline")).toHaveCount(1);
  const labels = studio.locator(".ts-plot text").filter({ hasText: /^B #/ });
  await expect(labels).toHaveCount(2);
  await expect
    .poll(async () =>
      labels.evaluateAll(([first, second]) =>
        first && second
          ? Math.abs(first.getBoundingClientRect().x - second.getBoundingClientRect().x)
          : Infinity,
      ),
    )
    .toBeLessThan(1);
  await studio.locator(".ts-stack .ts-grip").press("ArrowDown");
  await expect(studio.locator(".ts-stack .ts-grip")).toHaveAttribute("aria-valuenow", "55");
  await studio.focus();
  await shot(page, "groups");
  await studio.locator(".ts-tree-axis input").nth(1).uncheck();
  await expect(studio.locator(".ts-measurements article")).toHaveCount(2);
  await expect(studio.locator("[data-signal]")).toHaveCount(2);
});
test("A failed protective save resumes capture, a complete group closes the window", async ({ page }) => {
  const { studio, button } = await start(page);
  await page.evaluate(() => {
    let attempts = 0;
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => {
        if (++attempts === 1) throw new DOMException("Canceled", "AbortError");
        return navigator.storage.getDirectory();
      },
    });
  });
  const save = async () => {
    await button("关闭").click();
    await page.getByText("保存 CSV", { exact: true }).click();
    await page.getByText("保存到文件夹", { exact: true }).click();
  };
  await save();
  await expect(studio.locator(".ts-state")).toHaveText("采样中");
  await expect(studio.locator(".ts-export")).toHaveCount(0);
  const count = Number(await studio.locator(".ts-status b").nth(1).innerText());
  await expect
    .poll(async () => Number(await studio.locator(".ts-status b").nth(1).innerText()))
    .toBeGreaterThan(count);
  await save();
  await expect(studio).toHaveCount(0);
  const files = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const files: Record<string, string> = {};
    for await (const [name, handle] of (
      root as FileSystemDirectoryHandle & {
        entries(): AsyncIterable<[string, FileSystemDirectoryHandle | FileSystemFileHandle]>;
      }
    ).entries()) {
      if (handle.kind === "file" && name.startsWith("Trace_"))
        files[name] = await (await handle.getFile()).text();
    }
    return files;
  });
  expect(Object.keys(files)).toHaveLength(3);
  const key = Object.keys(files).find((key) => key.endsWith(".json"));
  if (!key) throw Error("Missing configuration");
  const meta = JSON.parse(files[key] ?? "");
  expect(meta.last).toBeGreaterThan(count);
  expect(files[meta.fileId + ".csv"]?.trim().split("\r\n")).toHaveLength(meta.last + 1);
  expect(files[meta.fileId + ".events.csv"]).toContain("pause");
});
test("Restores layout and channels without collecting or restoring readings", async ({ page }) => {
  const { studio, button } = await start(page);
  await button("分屏").click();
  await button("最大化").click();
  await waitForAutosave(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(studio).toBeVisible({ timeout: 15000 });
  await expect(studio.locator(".ts-state")).toHaveText("已停止");
  await expect(studio).toHaveAttribute("data-max", "true");
  await expect(studio.locator(".ts-channel")).toHaveCount(3);
  await expect(studio.getByRole("spinbutton", { name: "采样周期" })).toHaveValue("40");
  await expect(studio.locator(".ts-status b").nth(1)).toHaveText("0");
  await expect(studio.locator("tr[data-round]")).toHaveCount(0);
  await expect(button("分屏")).toHaveAttribute("aria-pressed", "true");
  await expect(studio.locator(".ts-measurements")).toBeVisible();
  await shot(page, "restored");
  await button("关闭").click();
  await expect(studio).toHaveCount(0);
  await page.getByRole("button", { name: "Trace 窗口管理" }).first().click();
  await page.getByText("Trace 1 · 已关闭").hover();
  await page.getByText("重新打开", { exact: true }).click();
  await expect(studio.locator(".ts-state")).toHaveText("已停止");
  await expect(studio.locator(".ts-channel")).toHaveCount(3);
});
