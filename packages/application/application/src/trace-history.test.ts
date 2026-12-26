import { describe, expect, it } from "vitest";
import type { TraceRound } from "@mamep2026/domain";
import {
  TraceHistory,
  TraceBudget,
  traceCells,
  planTraceReads,
  traceReservation,
  type TraceCapacity,
} from "./trace-history";

const sources = [100, 101, 102, 110].map((address) => ({
  rowId: "r" + address,
  id: "c" + address,
  address,
  quantity: 1,
}));
const config: TraceCapacity = { interval: 100, limit: 2, unit: "points", mode: "continuous" };
const frame = (elapsed: number) => ({
  elapsed,
  timestamp: 1000 + elapsed,
  duration: 1,
  gap: false,
  cells: new Map(),
});
describe("Trace history", () => {
  it("sorts and merges contiguous words while preserving the original slices and errors", () => {
    const plan = planTraceReads([...sources].reverse(), true);
    expect(plan.map((b) => b.read)).toEqual([
      { address: 100, quantity: 3, rowId: "r100" },
      { address: 110, quantity: 1, rowId: "r110" },
    ]);
    expect(planTraceReads(sources, false)).toHaveLength(4);
    expect(
      planTraceReads(
        [
          { address: 0, quantity: 125, id: "x", rowId: "x" },
          { address: 125, quantity: 1, id: "y", rowId: "y" },
        ],
        true,
      ),
    ).toHaveLength(2);
    const round: TraceRound = {
      version: 1,
      key: "w",
      generation: 1,
      taskId: "t",
      sheetId: "s",
      connectionId: "port",
      sequence: 1,
      route: { protocol: "rtu", unitAddress: 1 },
      timestamp: 100,
      elapsed: 0,
      duration: 20,
      interval: 100,
      last: false,
      blocks: [
        { address: 100, quantity: 3, rowId: "r100", words: [23, 24, 25], requestId: "req1" },
        {
          address: 110,
          quantity: 1,
          rowId: "r110",
          words: [],
          requestId: "req2",
          error: "TIMEOUT",
        },
      ],
    };
    const cells = traceCells(round, plan, (_, words) => words[0] ?? null);
    expect(Array.from(cells?.values() ?? [], (c) => c.numeric)).toEqual([23, 24, 25, null]);
    expect(cells?.get("c110")).toMatchObject({ error: "TIMEOUT", requestId: "req2", words: [] });
    expect(traceCells({ ...round, blocks: round.blocks.reverse() }, plan, () => 0)).toBeNull();
  });
  it("keeps an independent snapshot after all original slots are overwritten", () => {
    const history = new TraceHistory();
    history.append(frame(0), config);
    history.append(frame(100), config);
    history.freeze();
    history.append(frame(200), config);
    history.append(frame(300), config);
    history.append(frame(400), config);
    expect(history.view.map((r) => r.no)).toEqual([1, 2]);
    expect(history.total).toBe(5);
    history.live();
    expect(history.view.map((r) => r.no)).toEqual([4, 5]);
    history.clear();
    expect(history.view).toEqual([]);
    expect(history.total).toBe(0);
  });
  it("expires time windows using active elapsed time", () => {
    const history = new TraceHistory();
    for (const ms of [0, 100, 2000, 2050]) history.append(frame(ms), { ...config, unit: "seconds" });
    expect(history.view.map((r) => r.elapsed)).toEqual([100, 2000, 2050]);
  });
  it("retains old reservations after rejecting an oversized change", () => {
    const budget = new TraceBudget();
    const max = 64 * 1024 * 1024;
    const bytes = traceReservation(config, sources);
    expect(bytes).toBeGreaterThan(0);
    expect(budget.reserve("w", bytes, "android")).toBe(true);
    expect(budget.reserve("w", max + 1, "android")).toBe(false);
    expect(budget.total).toBe(bytes);
    expect(budget.reserve("x", max, "android")).toBe(true);
    expect(budget.reserve("y", max, "android")).toBe(false);
    budget.release("w");
    expect(budget.reserve("y", max, "android")).toBe(true);
    expect(budget.reserve("y", bytes, "android", { windowMB: 32, totalMB: 128 })).toBe(false);
    expect(budget.total).toBe(2 * max);
    expect(budget.reserve("y", max, "android", { windowMB: 128, totalMB: 256 })).toBe(true);
    expect(budget.reserve("y", max, "android", { windowMB: 129, totalMB: 256 })).toBe(false);
    expect(budget.limits("android").current.windowMB).toBe(128);
  });
});
