import type { TraceFrame } from "@mamep2026/application";
import { valueOfCell, type Channel } from "./channels";

export interface Range {
  start: number;
  end: number;
}
export type Axis = "elapsed" | "timestamp" | "no";
type Point = { x: number; y: number; order: number };
export function visible(rows: readonly TraceFrame[], axis: Axis, range: Range) {
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((rows[mid]?.[axis] ?? 0) < range.start) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((rows[mid]?.[axis] ?? 0) <= range.end) lo = mid + 1;
    else hi = mid;
  }
  return rows.slice(start, lo);
}

/** Preserve first, last and both extremes in their original order within each pixel. */
export function points(rows: readonly TraceFrame[], axis: Axis, range: Range, width: number, c: Channel) {
  const paths: Point[][] = [];
  let path: Point[] = [];
  let bucket: Point[] = [];
  let min = Infinity,
    max = -Infinity,
    pixel = -1;
  function flush() {
    if (!bucket.length) return;
    if (bucket.length <= 4) {
      path.push(...bucket);
      bucket = [];
      return;
    }
    const first = bucket[0];
    if (!first) return;
    const low = bucket.reduce((a, b) => (a.y < b.y ? a : b));
    const high = bucket.reduce((a, b) => (a.y > b.y ? a : b));
    const last = bucket.at(-1) ?? first;
    path.push(...[...new Set([first, low, high, last])].sort((a, b) => a.order - b.order));
    bucket = [];
  }
  for (const row of rows) {
    const y = valueOfCell(c, row.cells.get(c.id));
    if (row.gap || y === null) {
      flush();
      if (path.length) paths.push(path);
      path = [];
    }
    if (y === null) continue;
    const x = ((row[axis] - range.start) * width) / (range.end - range.start);
    if (Math.floor(x) !== pixel) flush();
    pixel = Math.floor(x);
    min = Math.min(min, y);
    max = Math.max(max, y);
    bucket.push({ x, y, order: row.no });
  }
  flush();
  if (path.length) paths.push(path);
  return { paths, min, max };
}
export function ticks(min: number, max: number) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { bottom: 0, top: 1, step: 0.2 };
  const span = max - min || Math.max(Math.abs(min) * 0.1, 1);
  const unit = 10 ** Math.floor(Math.log10(span / 4));
  const step = ([1, 2, 2.5, 5, 10].find((k) => k * unit >= span / 4) ?? 10) * unit;
  return {
    bottom: Math.floor((min - span * 0.05) / step) * step,
    top: Math.ceil((max + span * 0.05) / step) * step,
    step,
  };
}
