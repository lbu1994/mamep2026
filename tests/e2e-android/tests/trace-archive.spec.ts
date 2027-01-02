import { expect, type Locator } from "@playwright/test";
import { action, openHistory, sampleRows, signals, startWaves, test, toolbarAction, total } from "../helpers/trace";
import { exportCsv, exportTrace } from "../helpers/trace-documents";

test.skip(process.env.MAMEP_ANDROID_TRACE_RTU !== "1", "需要 USB 连接 ESP32 只读波形站 200");

function decodeSamples(buffer: Buffer) {
  const values: number[][] = [];
  const requests = new Set<string>();
  for (const line of buffer.toString("utf8").split("\n")) {
    if (!line.startsWith('{"rows":')) continue;
    const block: unknown = JSON.parse(line);
    if (!block || typeof block !== "object" || !("rows" in block) || !Array.isArray(block.rows)) {
      throw new Error("Trace 数据块缺少采样记录");
    }
    for (const row of block.rows) {
      if (!Array.isArray(row) || !Array.isArray(row[5])) throw new Error("采样记录格式错误");
      const cells: unknown[] = row[5];
      expect(cells).toHaveLength(signals.length);
      const ids = new Set<string>();
      const numbers = cells.map((cell) => {
        if (!Array.isArray(cell)) throw new Error("通道格式错误");
        const data: unknown = cell[1];
        if (!data || typeof data !== "object" || !("numeric" in data) || typeof data.numeric !== "number" ||
            !("requestId" in data) || typeof data.requestId !== "string" || !data.requestId) {
          throw new Error("通道缺少数值或请求编号");
        }
        ids.add(data.requestId);
        return data.numeric;
      });
      // 连续四通道同轮应共享一次 FC03，不同轮次必须来自新的请求。
      expect(ids.size).toBe(1);
      ids.forEach((id) => requests.add(id));
      values.push(numbers);
    }
  }
  expect(requests.size).toBe(values.length);
  return values;
}

function checkWaves(rows: number[][]) {
  const polarities = new Set<number>();
  for (const row of rows) {
    const [sine, square, saw, triangle] = row;
    if (sine === undefined || square === undefined || saw === undefined || triangle === undefined) {
      throw new Error("缺少波形通道");
    }
    // 锯齿波给出这一轮在 1 秒周期中的位置。允许 Int16 各通道独立舍入的误差。
    const phase = (1 + saw / (saw < 0 ? 32768 : 32767)) / 2;
    expect(Math.abs(sine - Math.sin(2 * Math.PI * phase) * 32767)).toBeLessThan(5);
    expect(Math.abs(triangle - (1 - 4 * Math.abs(phase - 0.5)) * 32767)).toBeLessThan(5);
    expect([32767, -32768]).toContain(square);
    if (saw !== 0) expect(square).toBe(saw < 0 ? 32767 : -32768);
    polarities.add(square);
  }
  expect(polarities.size).toBe(2);
}

async function checkLastSample(offline: Locator, finalRound: number, rows: number[][]) {
  await toolbarAction(offline, "Data");
  // 离线窗口从历史起点展示虚拟列表。滚到末尾后再核对实际轮次和四路值。
  await offline.locator(".ts-readings").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const last = sampleRows(offline).last();
  await expect(last).toHaveAttribute("data-round", String(finalRound));
  expect((await last.locator("td").allTextContents()).slice(2).map(Number)).toEqual(rows.at(-1));
}

test("系统保存真实四路 MTRACE，校验同轮数据并重载 MVIEW", async ({ phone }) => {
  test.skip(process.env.MAMEP_ANDROID_TRACE_SAF !== "1", "需系统文件选择器打开本机下载目录");
  const studio = await startWaves(phone);
  await expect.poll(() => total(studio), { timeout: 15_000 }).toBeGreaterThan(130);
  await action(studio, "Stop").click();
  await expect(studio.locator(".ts-state")).toHaveText("Stopped");
  const file = await exportTrace(studio, "mtrace");
  const rows = decodeSamples(file.buffer);
  expect(rows).toHaveLength(128);
  checkWaves(rows);
  const offline = await openHistory(studio, [file]);
  await expect(offline.locator(".ts-status b").first()).toHaveText("128");
  await expect(offline.locator("[data-signal] path")).toHaveCount(signals.length);
  await toolbarAction(offline, "Split");
  const view = await exportTrace(offline, "mview");
  const saved: unknown = JSON.parse(view.buffer.toString());
  expect(saved).toMatchObject({ kind: "MVIEW", length: 128, refs: [{ name: file.name }] });
  expect(saved).not.toHaveProperty("rows");
  const linked = await openHistory(offline, [view, file]);
  await expect(linked.locator(".ts-status b").first()).toHaveText("128");
  await checkLastSample(linked, await total(studio), rows);
});

test("系统导出 CSV 数据、元数据和事件，再按组打开分析", async ({ phone }) => {
  test.skip(process.env.MAMEP_ANDROID_TRACE_SAF !== "1", "需系统文件选择器打开本机下载目录");
  const studio = await startWaves(phone);
  await action(studio, "Stop").click();
  await expect(studio.locator(".ts-state")).toHaveText("Stopped");
  const finalRound = await total(studio);
  const files = await exportCsv(studio);
  const [data, meta] = files;
  if (!data || !meta) throw new Error("导出组不完整");
  const lines = data.buffer.toString().trim().split(/\r?\n/);
  expect(lines.shift()).toBe("No,Timestamp,Elapsed_ms," + signals.join(","));
  expect(lines).toHaveLength(Math.min(finalRound, 128));
  const metadata: unknown = JSON.parse(meta.buffer.toString());
  expect(metadata).toMatchObject({ last: finalRound, format: "value" });
  const values = lines.map((line) => line.split(",").slice(3).map(Number));
  checkWaves(values);
  const offline = await openHistory(studio, files);
  await expect(offline.locator(".ts-status b").first()).toHaveText(String(lines.length));
  await checkLastSample(offline, finalRound, values);
});

test("持续采样时历史缓存有界、波形持续更新并记录 WebView 内存", async ({ phone }, info) => {
  const seconds = Number(process.env.MAMEP_ANDROID_TRACE_SECONDS ?? "120");
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 3600) {
    throw new Error("MAMEP_ANDROID_TRACE_SECONDS 须为 60–3600 的整数");
  }
  test.setTimeout((seconds + 100) * 1000);
  const studio = await startWaves(phone);
  const cdp = await phone.context().newCDPSession(phone);
  const readings: { elapsedMs: number; samples: number; jsHeapBytes: number }[] = [];
  const started = Date.now();
  try {
    let count = await total(studio);
    while (Date.now() - started < seconds * 1000) {
      await expect.poll(() => total(studio), {
        timeout: 15_000, intervals: [1000, 2000, 2000],
      }).toBeGreaterThan(count + 50);
      count = await total(studio);
      await expect(studio.locator(".ts-state")).toHaveText("Sampling");
      if (count > 128) await expect(studio.locator(".ts-status")).toContainText("Retained 128");
      await expect(studio.locator("[data-signal] path")).toHaveCount(signals.length);
      await expect(sampleRows(studio).last().locator("td").nth(3)).toHaveText(/^(32767|-32768)$/);
      const { usedSize } = await cdp.send("Runtime.getHeapUsage");
      readings.push({ elapsedMs: Date.now() - started, samples: count, jsHeapBytes: usedSize });
    }
    await action(studio, "Stop").click();
    await expect(studio.locator(".ts-state")).toHaveText("Stopped");
    await expect(studio.locator(".ts-status")).toContainText("Retained 128");
    await expect(sampleRows(studio).last()).toHaveAttribute("data-round", String(await total(studio)));
    const heaps = readings.map((r) => r.jsHeapBytes);
    console.log("[Trace]", { seconds, count, minHeap: Math.min(...heaps), maxHeap: Math.max(...heaps) });
  } finally {
    await cdp.detach();
    await info.attach("trace-memory", { body: JSON.stringify(readings), contentType: "application/json" });
  }
});
