import { describe, it, expect } from "vitest";
import { ok, type TraceProfile } from "@mamep2026/domain";
import { delta, subset, statistics } from "./measurement";
import { csvGroup, saveGroup } from "./csv";
import { Journal } from "./journal";
import { copyRange } from "./table";
import type { Channel } from "./channels";

const channel: Channel = {
  id: "a",
  rowId: "a",
  name: '=a,"b"',
  address: 0,
  quantity: 1,
  scalar: false,
  type: "signed",
  unit: "V",
  color: 1,
  visible: true,
  enabled: true,
  group: 1,
  scale: 0.25,
  offset: -1,
  digits: 0,
};
const profile: TraceProfile = {
  id: "w",
  number: 1,
  name: "W1",
  open: true,
  channels: [channel],
  config: { limit: 100, interval: 20, unit: "points", mode: "continuous" },
  mode: "split",
  format: "both",
  axis: "elapsed",
  side: true,
  split: 50,
  width: 20,
  scales: [],
  columns: [],
  columnWidths: {},
  analysis: "measure",
  scope: "all",
  waitSeconds: 0,
  log: "errors",
};
const rows = [8, 1, null, 9, 10].map((numeric, index) => ({
  no: index + 10,
  elapsed: index * 20,
  timestamp: 1000 + index * 20 + (index >= 3 ? 100 : 0),
  duration: 4,
  gap: index === 3,
  cells: new Map([
    [
      "a",
      {
        numeric,
        words: numeric === null ? [] : [numeric],
        requestId: "req" + index,
        ...(numeric === null ? { error: "TIMEOUT" } : {}),
      },
    ],
  ]),
}));
const view = { rows, axis: profile.axis, range: { start: 0, end: 40 }, a: 13, b: 11 };
function group() {
  return csvGroup(
    {
      profile,
      rows: subset(view, "cursors"),
      channels: [channel, { ...channel, id: "b" }],
      format: "both",
      stats: true,
      taskId: "t",
      sheetId: "s",
      events: [{ timestamp: 1100, no: 12, event: "disabled", channel: "absent", reason: "" }],
    },
    "Trace_1_100",
  );
}
describe("Trace analysis and export", () => {
  it("uses signed deltas and inclusive endpoints with equal sample weight", () => {
    expect(delta(rows, rows[3], rows[1])).toEqual({ no: -2, elapsed: -40, wall: -140, interruption: 100 });
    const continuous = rows.map((row) => ({ ...row, gap: false }));
    expect(delta(continuous, continuous[1], continuous[3])?.interruption).toBe(0);
    expect(delta(rows, rows[1], rows[4])?.interruption).toBe(100);
    const selected = subset(view, "cursors");
    expect(selected.map((r) => r.no)).toEqual([11, 12, 13]);
    expect(subset(view, "time", 20, 60)).toEqual(selected);
    expect(subset(view, "numbers", 11, 13)).toEqual(selected);
    expect(subset(view, "visible")).toEqual(rows.slice(0, 3));
    expect(subset({ ...view, b: null }, "cursors")).toEqual([]);
    expect(statistics(selected, channel)).toEqual({
      min: -0.75,
      max: 1.25,
      mean: 0.25,
      span: 2,
      std: 1,
      rms: expect.closeTo(Math.sqrt(1.0625), 10),
      valid: 2,
      missing: 1,
    });
    expect(statistics(rows.slice(2, 3), channel)).toMatchObject({
      mean: null,
      rms: null,
      std: null,
      valid: 0,
      missing: 1,
    });
  });
  it("copies a reversed rectangle with headers, blanks and unrounded values", () => {
    expect(
      copyRange(
        { from: { row: 13, col: 1 }, to: { row: 11, col: 0 } },
        rows,
        [
          { id: "no", title: "No", read: (r) => String(r.no) },
          { id: "a", title: "=x", read: (r, full) => (r.no === 12 ? "--" : full ? "1.25" : "1") },
        ],
        true,
        true,
      ),
    ).toBe("No\t'=x\r\n11\t1.25\r\n12\t\r\n13\t1.25");
  });
  it("keeps raw words and escapes names without changing numeric values", () => {
    const [data, meta, events, stats] = group();
    expect(data?.content).toContain('\ufeffNo,Timestamp,Elapsed_ms,"\'=a,""b""_Raw"');
    expect(data?.content).toContain(",0x0001,-0.75,,\r\n");
    expect(data?.content).toContain(",40,,,,\r\n");
    expect(JSON.parse(meta?.content ?? "").channels[1].columns[0]).toBe('\'=a,"b"_Raw_2');
    expect(events?.content).toContain(",failure,TIMEOUT");
    expect(events?.content).toContain(",recovered,");
    expect(events?.content).not.toContain("disabled");
    expect(stats?.content).toContain(",11,13,-0.75,1.25,0.25,2,");
  });
  it("requires every file and distinguishes download from confirmed saves", async () => {
    const files = group(),
      signal = new AbortController().signal;
    let n = 0;
    const saveTextFile = async () => ok({ saved: ++n !== 2, filePath: String(n) });
    expect(await saveGroup({ saveTextFile }, files, false, signal)).toEqual({
      state: "cancel",
      completed: 1,
    });
    expect(await saveGroup({ saveTextFile }, files, true, signal)).toEqual({
      state: "downloaded",
      completed: 4,
    });
    expect(await saveGroup({ saveTextFile }, files, false, signal)).toEqual({ state: "saved", completed: 4 });
    expect(
      await saveGroup(
        { saveTextFile: async () => ok({ saved: true, filePath: "same" }) },
        files,
        false,
        signal,
      ),
    ).toEqual({ state: "failed", completed: 1 });
  });
  it("leaves a newer tail, frozen prefix, or replacement task protected", () => {
    const journal = new Journal();
    journal.confirm(journal.token("t", 11, 14));
    expect(journal.covered("t", 14, 4, null)).toBe(true);
    expect(journal.covered("t", 14, 4, rows)).toBe(false);
    expect(journal.covered("t", 15, 4, null)).toBe(false);
    expect(journal.covered("next", 14, 4, null)).toBe(false);
  });
});
