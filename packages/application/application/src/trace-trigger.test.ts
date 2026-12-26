import { expect, it } from "vitest";
import type { TraceTrigger } from "@mamep2026/domain";
import { triggerPlan, TriggerGate } from "./trace-trigger";
const condition = { channel: "x", op: "gt", low: 10, high: 20 } as const;
const rule: TraceTrigger = {
  logic: "all",
  rules: [condition],
  mode: "repeat",
  hysteresis: 0,
  holdoff: 0,
  sustain: 1,
  unit: "points",
  range: "points",
  before: 2,
  after: 1,
};
function feed(config: Partial<TraceTrigger> = {}) {
  const gate = new TriggerGate({ ...rule, ...config });
  const hits: number[][] = [];
  let no = 0;
  function row(x: number | null, y: number | null = null, elapsed = no * 10, gap = false) {
    no++;
    const frame = { no, timestamp: 1000 + elapsed, elapsed, duration: 1, gap, cells: new Map() };
    const a = gate.push(frame, (id) => (id === "x" ? x : y));
    if (a) hits.push([a.no, no]);
  }
  return { hits, row, gate };
}
it("keeps the first qualifying sample and the actual delayed confirmation", () => {
  const { hits, row } = feed({ sustain: 50, unit: "ms" });
  row(12, null, 1);
  row(null, null, 25);
  row(11, null, 35);
  row(11, null, 79);
  row(13, null, 115);
  row(13, null, 150);
  expect(hits).toEqual([[3, 5]]);
});
it("does not rearm on unknown data or issue deferred hits after holdoff", () => {
  const { hits, row, gate } = feed({ hysteresis: 3, holdoff: 60 });
  row(11);
  row(null);
  row(14);
  gate.interrupt();
  row(11);
  row(7);
  row(12);
  row(15);
  row(14);
  row(9);
  row(15);
  row(7);
  row(11);
  expect(hits).toEqual([
    [1, 1],
    [12, 12],
  ]);
});
it("checks both channels on the same round and uses three valued logic", () => {
  const rules = [condition, { ...condition, channel: "y", op: "lt" as const }];
  const all = feed({ rules }),
    any = feed({ rules, logic: "any" });
  for (const f of [all, any]) {
    f.row(null, 5);
    f.row(12, 5);
    f.row(12, null);
    f.row(8, 15);
    f.row(15, 9);
  }
  expect(all.hits).toEqual([
    [2, 2],
    [5, 5],
  ]);
  expect(any.hits).toEqual([
    [1, 1],
    [5, 5],
  ]);
});
it("only confirms an edge with adjacent valid neighbors and sustained destination", () => {
  const { row, hits } = feed({ rules: [{ ...condition, op: "rise" }], sustain: 2 });
  row(1);
  row(null);
  row(15);
  row(16);
  row(1);
  row(12, null, 50, true);
  row(12);
  row(1);
  row(10);
  row(11);
  row(12);
  expect(hits).toEqual([[9, 10]]);
});
it("handles an explicit missing rule and interrupts unconfirmed candidates on pause", () => {
  const { row, gate, hits } = feed({ rules: [{ ...condition, op: "missing" }], sustain: 2 });
  row(null);
  gate.interrupt();
  row(null);
  row(null);
  row(null);
  expect(hits).toEqual([[2, 3]]);
});
it("counts the trigger once and budgets any extension to B", () => {
  const config = { unit: "points" as const, mode: "continuous" as const, limit: 101, interval: 10 };
  expect(triggerPlan({ ...rule, range: "percent", before: 30, after: 70 }, config)).toMatchObject({
    left: 30,
    right: 70,
    count: 101,
  });
  expect(
    triggerPlan({ ...rule, range: "ms", before: 20, after: 30, unit: "ms", sustain: 51 }, config),
  ).toMatchObject({ count: 9, extended: true });
  expect(
    triggerPlan(
      { ...rule, range: "percent", before: 50, after: 50 },
      { ...config, unit: "seconds", limit: 1, interval: 40 },
    ),
  ).toMatchObject({ left: 12, right: 13, count: 26, capacity: 26 });
});

it("requires a real reset past hysteresis after a missing sample", () => {
  const { row, hits } = feed({ hysteresis: 3 });
  for (const x of [11, null, 9, 12, 7, 12]) row(x);
  expect(hits).toEqual([
    [1, 1],
    [6, 6],
  ]);
});
it("does not reuse a past edge to initiate an AND match", () => {
  const { row, hits } = feed({
    rules: [
      { ...condition, op: "rise" },
      { ...condition, channel: "y" },
    ],
  });
  row(1, 1);
  row(12, 1);
  row(13, 11);
  row(1, 11);
  row(11, 11);
  expect(hits).toEqual([[5, 5]]);
});
