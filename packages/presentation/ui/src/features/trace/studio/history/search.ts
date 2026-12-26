import type { TraceFrame } from "@mamep2026/application";
import { valueOfCell, type Channel } from "../channels";

export { traceOperators as operators } from "@mamep2026/domain";
import type { TraceComparison as Operator } from "@mamep2026/domain";
export type { Operator };
export type Query = {
  channel: Channel;
  op: Operator;
  low: number;
  high: number;
  min: number;
  unit: "ms" | "points";
};
export type Hit = {
  id: number;
  first: number;
  last: number;
  start: number;
  end: number;
  min: number | null;
  max: number | null;
};

function matches({ low, high, op }: Query, value: number | null, prev: number | null) {
  if (value === null) return op === "missing";
  const inside = value >= low && value <= high;
  switch (op) {
    case "missing":
      return false;
    case "gt":
      return value > low;
    case "gte":
      return value >= low;
    case "lt":
      return value < low;
    case "lte":
      return value <= low;
    case "eq":
      return value === low;
    case "ne":
      return value !== low;
    case "inside":
      return inside;
    case "outside":
      return !inside;
  }
  if (prev === null) return false;
  const up = prev < low && value >= low,
    down = prev > low && value <= low;
  switch (op) {
    case "rise":
      return up;
    case "fall":
      return down;
    case "cross":
      return up || down;
    case "enter":
      return inside && (prev < low || prev > high);
    case "exit":
      return !inside && prev >= low && prev <= high;
  }
}
export class Search {
  query: Query | null = null;
  live = false;
  hits: Hit[] = [];
  total = 0;
  selected = 0;
  private run: Hit | null = null;
  private prev: number | null = null;
  private last = 0;
  select(id: number) {
    this.selected = id;
  }
  clear() {
    this.stop();
    this.query = null;
    this.total = 0;
    this.hits = [];
    this.selected = 0;
  }
  stop() {
    this.live = false;
    this.run = null;
    this.prev = null;
    this.last = 0;
  }
  start(query: Query, rows?: readonly TraceFrame[]) {
    this.clear();
    this.query = query;
    this.live = true;
    if (rows) {
      for (const row of rows) this.push(row);
      this.stop();
    }
  }
  push(row: TraceFrame) {
    const q = this.query;
    if (!this.live || !q) return;
    if (row.gap || row.no !== this.last + 1) {
      this.prev = null;
      this.run = null;
    }
    const value = valueOfCell(q.channel, row.cells.get(q.channel.id));
    const ok = matches(q, value, this.prev);
    this.prev = value;
    this.last = row.no;
    if (!ok) {
      this.run = null;
      return;
    }
    const hit = this.run ?? {
      id: 0,
      first: row.no,
      last: row.no,
      start: row.elapsed,
      end: row.elapsed,
      min: value,
      max: value,
    };
    this.run = hit;
    hit.last = row.no;
    hit.end = row.elapsed;
    if (value !== null) {
      hit.min = Math.min(value, hit.min ?? value);
      hit.max = Math.max(value, hit.max ?? value);
    }
    if (hit.id || (q.unit === "points" ? hit.last - hit.first + 1 : hit.end - hit.start) < q.min) return;
    hit.id = ++this.total;
    this.hits.push(hit);
    if (this.hits.length > 1000) this.hits.shift();
  }
}
