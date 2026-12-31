import { assign, channelLayout, emptyPlot, layout, plotPatch, plotted } from "../plot-layout";
import { it, expect, vi } from "vitest";
import type { TraceFrame } from "@mamep2026/application";
import type { TraceProfile } from "@mamep2026/domain";
import type { TraceSource, TracePort } from "@mamep2026/platform-api";
import { archiveFile, Segment, openTrace, type Marks } from "./archive";
import { statistics, delta, sample } from "../measurement";
import { Search } from "./search";
import { Capture } from "../capture";
import { csvGroup, type ExportSource } from "../csv";
import { importCsv, initial, inspectCsv } from "./import-csv";
import { useAppStore } from "../../../../state/app-store";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { defaults } from "./recorder";
const channel = {
  id: "X",
  rowId: "Row1",
  name: "Amplitude",
  type: "unsigned16",
  address: 0,
  quantity: 1,
  scalar: false,
  scale: 2,
  offset: 1,
  digits: 1,
  color: 2,
  visible: true,
  enabled: true,
  group: 1,
  unit: "V",
};
const profile: TraceProfile = {
  id: "window-1",
  name: "Wave",
  number: 1,
  open: true,
  mode: "split",
  channels: [channel],
  config: { mode: "continuous", unit: "points", interval: 20, limit: 500 },
  side: null,
  split: 50,
  width: 24,
  log: "errors",
  waitSeconds: 0,
  format: "both",
  axis: "elapsed",
  scope: "all",
  analysis: null,
  columns: [],
  columnWidths: {},
  scales: [],
};
const view: Marks = { clock: "wall", a: 3, b: 5, range: { start: 0, end: 500 } };
const signal = new AbortController().signal;
function frame(no: number, value: number | null = no, gap = false): TraceFrame {
  return {
    no,
    timestamp: 1700000000000 + no * 20,
    elapsed: no * 20,
    duration: 4,
    gap,
    cells: new Map([["X", { words: value === null ? [] : [value], requestId: "req", numeric: value }]]),
  };
}
function source(start: number, n: number): ExportSource {
  return {
    profile,
    format: "both",
    channels: [channel],
    taskId: "recording",
    sheetId: "sheet",
    stats: false,
    rows: Array.from({ length: n }, (_, i) => frame(i + start)),
    events: [],
  };
}
function file(name: string, content: string): TraceSource {
  const bytes = new TextEncoder().encode(content);
  return { name, size: bytes.length, read: async (pos, len) => bytes.slice(pos, pos + len) };
}
function part(n: number, start: number, len: number) {
  const writer = new Segment("part" + n, n);
  return file(n + ".mtrace", writer.encode(source(start, len), view) + writer.end());
}
it("queries disjoint files in sequence order, avoids duplicate samples and closes a gap", async () => {
  const a = part(1, 1, 3),
    b = part(2, 4, 3),
    c = part(3, 7, 3);
  const full = await openTrace([b, c, b, a], signal);
  expect(full.incomplete).toBe(false);
  expect(statistics(full.rows, channel)).toMatchObject({ mean: 11, valid: 9, min: 3, max: 19 });
  const missing = await openTrace([a, c], signal);
  expect(missing.incomplete).toBe(true);
  expect(sample(missing.rows, 7)?.gap).toBe(true);
  expect(delta(missing.rows, sample(missing.rows, 3), sample(missing.rows, 8))?.no).toBe(5);
  const partial = await openTrace([a, b, c], signal, 2, 4);
  expect(partial.rows.map((r) => r.no)).toEqual([3, 4, 5, 6]);
  expect(partial.more).toBe(true);
});
it("isolates a damaged block and rejects a different file under a matching filename", async () => {
  const writer = new Segment("one", 1);
  const text = writer.encode(source(1, 132), view) + writer.end();
  const damaged = text.replace('"numeric":83', '"numeric":89');
  expect(text).not.toEqual(damaged);
  const archive = await openTrace([file("one.mtrace", damaged)], signal);
  expect(archive.rows).toHaveLength(68);
  expect(sample(archive.rows, 129)?.gap).toBe(true);
  const ref = archiveFile(source(1, 3), "view", view, archive.refs);
  await expect(
    openTrace([file("view.mview", ref.content), { ...part(1, 1, 3), name: "one.mtrace" }], signal),
  ).rejects.toThrow();
  const cancel = new AbortController();
  cancel.abort();
  await expect(openTrace([file("one.mtrace", text)], cancel.signal)).rejects.toThrow();
});
it("imports a complete CSV group and preserves converted values", async () => {
  for (const format of ["value", "raw", "both"] as const) {
    const files = csvGroup({ ...source(15, 5), format }, "Sample").map((f) =>
      file(f.suggestedName, f.content),
    );
    const result = await importCsv(
      files,
      await inspectCsv(files, ",", signal),
      initial,
      profile,
      useAppStore.getState().dataTypeResolver,
      signal,
      0,
      50,
    );
    expect(result.rows.map((r) => r.no)).toEqual([15, 16, 17, 18, 19]);
    expect(statistics(result.rows, channel).mean).toBe(35);
  }
});
it("skips missing neighbors, uses elapsed duration and bounds live matches", () => {
  const search = new Search();
  const q = { channel, op: "rise" as const, low: 10, high: 15, min: 1, unit: "points" as const };
  search.start(q, [
    frame(1, 1),
    frame(2, null),
    frame(3, 8),
    frame(4, 2),
    frame(5, 9, true),
    frame(6, 1),
    frame(7, 6),
  ]);
  expect(search.hits.map((h) => h.first)).toEqual([7]);
  search.start({ ...q, op: "gt", unit: "ms", min: 40 }, [
    frame(1, 8),
    frame(2, 9),
    frame(3, 10),
    frame(4, 11, true),
  ]);
  expect(search.hits).toMatchObject([{ first: 1, last: 3, min: 17, max: 21 }]);
  search.start(q);
  for (let i = 1; i <= 2200; i++) search.push(frame(i, i % 2 ? 0 : 10));
  expect(search.hits).toHaveLength(1000);
  expect(search.total).toBe(1100);
  search.stop();
  search.push(frame(2201));
  expect(search.total).toBe(1100);
});
function fixture() {
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  if (!sheet) throw Error();
  sheet.traceProfiles = [profile];
  useAppStore.setState({ workspace });
  const capture = new Capture(profile.id, sheet.sheetId, profile);
  capture.taskId = "test";
  capture.status = "running";
  return capture;
}
it("records two file formats through ordered writes, drains on stop and rotates", async () => {
  for (const format of ["csv", "mtrace"] as const) {
    const c = fixture(),
      rec = c.recorder;
    const files = new Map<string, string>();
    const port: TracePort = async (cmd) => {
      if (cmd.op === "append")
        for (const p of cmd.parts) {
          const name = cmd.segment + "." + p.suffix;
          files.set(name, (files.get(name) ?? "") + p.text);
        }
      return { version: 1, state: "written", bytes: 80, firstSegment: 1 };
    };
    await rec.open(port, { ...defaults(false), split: "time", minutes: 1, format }, "Test");
    for (let i = 1; i <= 5; i++) rec.push({ ...frame(i), elapsed: i * 21000 });
    rec.stop();
    await vi.waitFor(() => expect(rec.busy).toBe(false));
    expect(rec.committed).toBe(5);
    expect(files.size).toBe(format === "csv" ? 6 : 2);
    const streams = Array.from(files, ([k, v]) => file(k, v));
    const result =
      format === "csv"
        ? await importCsv(
            streams,
            await inspectCsv(streams, ",", signal),
            initial,
            profile,
            useAppStore.getState().dataTypeResolver,
            signal,
            0,
            50,
          )
        : await openTrace(streams, signal);
    expect(result.incomplete).toBe(false);
    expect(result.rows.map((r) => r.no)).toEqual([1, 2, 3, 4, 5]);
  }
});
it("stops a failed disk task and leaves sampling active by default", async () => {
  const c = fixture();
  const port: TracePort = async (cmd) => ({
    version: 1,
    state: cmd.op === "append" ? "space" : "written",
    bytes: 0,
    firstSegment: 1,
  });
  await c.recorder.open(port, defaults(false), "Test");
  c.recorder.push(frame(1));
  c.recorder.flush();
  await vi.waitFor(() => expect(c.recorder.busy).toBe(false));
  expect(c.recorder.state).toBe("space");
  expect(c.active).toBe(true);
  expect(c.recorder.committed).toBe(0);
});

it("shares samples across plots and excludes a third unit even when its peers are hidden", () => {
  const amps = { ...channel, id: "I", unit: "A", visible: false };
  const speed = { ...channel, id: "N", unit: "rpm" };
  const channels = [channel, amps, speed];
  const first = { ...emptyPlot([]), left: ["X"], right: ["I"] };
  expect(assign(first, speed, channels)).toBeUndefined();
  expect(assign(first, amps, channels, "left")).toBeUndefined();
  const plots = layout({ ...profile, channels });
  expect(plots).toMatchObject([{ left: ["X"], right: ["I"] }, { left: ["N"] }]);
  const second = { ...emptyPlot([first]), left: ["X"], right: ["N"] };
  const config = { ...profile, channels, plots: [first, second] };
  expect(plotted(config, second).map((c) => c.id)).toEqual(["X", "N"]);
  expect(channelLayout(config, [amps, speed])).toMatchObject([
    { left: [], right: ["I"] },
    { left: [], right: ["N"] },
  ]);
  expect(plotPatch(config, [first]).plots).toEqual([first]);
  expect(config.channels).toEqual(channels);
});

it("reuses overflow axes without taking a different source group's number", () => {
  const speed = { ...channel, id: "N", unit: "rpm" };
  const extra = { ...speed, id: "M" };
  const channels = [
    channel,
    { ...channel, id: "I", unit: "A" },
    speed,
    extra,
    { ...channel, id: "T", unit: "K", group: 2 },
  ];
  expect(layout({ ...profile, channels })).toMatchObject([
    { id: 1, left: ["X"], right: ["I"] },
    { id: 3, left: ["N", "M"], right: [] },
    { id: 2, left: ["T"], right: [] },
  ]);
  const plots = [
    { ...emptyPlot([]), left: ["X"] },
    { ...emptyPlot([]), id: 2, left: ["N"] },
  ];
  expect(
    channelLayout({ ...profile, channels: [channel, speed], plots }, [channel, speed, extra]),
  ).toMatchObject([{ left: ["X"], right: [] }, { left: ["N", "M"] }]);
});

it("keeps the two plot references when exporting one channel and omits excluded channels", async () => {
  const other = { ...channel, id: "Y", unit: "A" };
  const plots = [
    { ...emptyPlot([]), left: ["X"], right: ["Y"] },
    { id: 2, name: "Detail", left: ["X"], right: [], collapsed: true },
  ];
  const input = {
    ...source(1, 5),
    profile: { ...profile, channels: [channel, other], plots },
  };
  const writer = new Segment("plots", 1);
  const result = await openTrace([file("plots.mtrace", writer.encode(input, view) + writer.end())], signal);
  expect(result.profile.plots).toEqual([{ ...plots[0], right: [] }, plots[1]]);
  expect(result.profile.channels).toHaveLength(1);
  expect(result.rows).toHaveLength(5);
});
