import type { TraceFrame } from "@mamep2026/application";
import { valueOfCell, type Channel } from "./channels";
import { visible, type Range, type Axis } from "./series";

export function sample(rows: readonly TraceFrame[], no: number | null) {
  if (no === null) return;
  const row = rows[no - (rows[0]?.no ?? 0)];
  if (row?.no === no) return row;
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const point = rows[mid];
    if (!point) return;
    if (point.no === no) return point;
    if (point.no < no) lo = mid + 1;
    else hi = mid;
  }
  return undefined;
}
export function delta(rows: readonly TraceFrame[], a: TraceFrame | undefined, b: TraceFrame | undefined) {
  if (!a || !b) return null;
  const wall = b.timestamp - a.timestamp;
  const elapsed = b.elapsed - a.elapsed;
  // Count only marked breaks. Wall and monotonic clocks round differently on continuous runs.
  let interruption = 0;
  for (let i = rows.indexOf(a.no < b.no ? a : b) + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.no > Math.max(a.no, b.no)) break;
    if (!row.gap) continue;
    const previous = rows[i - 1];
    if (previous) {
      const gap = row.timestamp - previous.timestamp - (row.elapsed - previous.elapsed);
      interruption += Math.max(0, gap);
    }
  }
  return {
    no: b.no - a.no,
    wall,
    elapsed,
    interruption: Math.round(interruption),
  };
}
export function statistics(rows: readonly TraceFrame[], channel: Channel) {
  let valid = 0,
    mean = 0,
    m2 = 0,
    peak = 0,
    squares = 0,
    low = Infinity,
    high = -Infinity;
  for (const row of rows) {
    const x = valueOfCell(channel, row.cells.get(channel.id));
    if (x === null) continue;
    valid++;
    const diff = x - mean;
    mean += diff / valid;
    m2 += diff * (x - mean);
    const magnitude = Math.abs(x);
    if (magnitude > peak) {
      squares = squares * (peak / magnitude) ** 2 + 1;
      peak = magnitude;
    } else if (peak) squares += (x / peak) ** 2;
    low = Math.min(low, x);
    high = Math.max(high, x);
  }
  return {
    min: valid ? low : null,
    max: valid ? high : null,
    mean: valid ? mean : null,
    span: valid ? high - low : null,
    rms: valid ? peak * Math.sqrt(squares / valid) : null,
    std: valid ? Math.sqrt(Math.max(0, m2 / valid)) : null,
    valid,
    missing: rows.length - valid,
  };
}
export const metrics = ["min", "max", "mean", "span", "rms", "std", "valid", "missing"] as const;
export type Scope = "all" | "visible" | "cursors" | "numbers" | "time";
export interface Slice {
  rows: readonly TraceFrame[];
  axis: Axis;
  range: Range;
  a: number | null;
  b: number | null;
}
export function subset(view: Slice, scope: Scope, start = 0, end = 0) {
  if (scope === "all") return view.rows;
  if (scope === "visible") return visible(view.rows, view.axis, view.range);
  if (scope === "cursors") {
    if (view.a === null || view.b === null) return [];
    start = Math.min(view.a, view.b);
    end = Math.max(view.a, view.b);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return [];
  return visible(view.rows, scope === "time" ? "elapsed" : "no", { start, end });
}
export function precision(n: number | null, digits = -1) {
  return n === null || !Number.isFinite(n)
    ? "--"
    : digits < 0
      ? String(Number(n.toPrecision(10)))
      : n.toFixed(digits);
}
