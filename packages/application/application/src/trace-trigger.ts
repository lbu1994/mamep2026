import type { TraceRule, TraceTrigger } from "@mamep2026/domain";
import { traceCapacity, type TraceCapacity, type TraceFrame } from "./trace-history";

export function triggerPlan(rule: TraceTrigger, config: TraceCapacity) {
  const capacity = traceCapacity(config);
  const percent = rule.range === "percent";
  const timed = rule.range === "ms" || (percent && config.unit === "seconds");
  const total = timed ? config.limit * 1000 : capacity - 1;
  const before = percent ? Math.floor((total * rule.before) / 100) : rule.before;
  const after = percent ? total - before : rule.after;
  const delay = rule.unit === "ms" ? rule.sustain : (rule.sustain - 1) * config.interval;
  const duration = timed ? after : after * config.interval;
  // Only past frames inside the window count. The post-trigger side must reach its deadline.
  const left = timed ? Math.floor(before / config.interval) : before;
  const right = Math.max(
    timed ? Math.ceil(after / config.interval) : after,
    Math.ceil(delay / config.interval),
  );
  return { before, after, timed, left, right, count: left + right + 1, extended: delay > duration, capacity };
}

type Truth = boolean | null;
class Condition {
  private last: number | null = null;
  private held = false;
  private direction = 0;
  reset(keepLevel = false) {
    this.last = null;
    if (keepLevel) return;
    this.held = false;
    this.direction = 0;
  }
  releaseEdge() {
    this.held = false;
    this.direction = 0;
  }
  evaluate(rule: TraceRule, x: number | null, h: number, latched: boolean): Truth {
    const { op, low, high } = rule;
    const prev = this.last;
    if (x === null) {
      this.reset(latched);
      return op === "missing" ? true : null;
    }
    this.last = x;
    const old = this.held;
    const inside = x >= low && x <= high;
    const wasInside = prev !== null && prev >= low && prev <= high;
    const rising = prev !== null && prev < low && x >= low;
    const falling = prev !== null && prev > low && x <= low;
    const expanded = x >= low - h && x <= high + h;
    const outer = x < low + h || x > high - h;
    switch (op) {
      case "missing":
        return false;
      case "gt":
        return (this.held = x > (old ? low - h : low));
      case "gte":
        return (this.held = old && h > 0 ? x > low - h : x >= low);
      case "lt":
        return (this.held = x < (old ? low + h : low));
      case "lte":
        return (this.held = old && h > 0 ? x < low + h : x <= low);
      case "eq":
        return (this.held = old ? Math.abs(x - low) <= h : x === low);
      case "ne":
        return x !== low;
      case "inside":
        return (this.held = old ? expanded : inside);
      case "outside":
        return (this.held = old ? outer : !inside);
      case "enter":
      case "exit":
        if (prev === null && !old) return null;
        return (this.held =
          op === "enter" ? (old ? expanded : !wasInside && inside) : old ? outer : wasInside && !inside);
      case "rise":
      case "fall":
      case "cross":
        if (prev === null && !old) return null;
        if (old && (this.direction === 1 ? (h ? x > low - h : x >= low) : h ? x < low + h : x <= low))
          return true;
        this.direction = rising && op !== "fall" ? 1 : falling && op !== "rise" ? -1 : 0;
        return (this.held = this.direction !== 0);
    }
  }
}

// A false combination releases the latch. A lost sample can only cancel confirmation.
export class TriggerGate {
  readonly rule: TraceTrigger;
  private conditions: Condition[];
  private latched = false;
  private since = -Infinity;
  private crossSide = 0;
  candidate: TraceFrame | null = null;
  constructor(rule: TraceTrigger) {
    this.rule = rule;
    this.conditions = rule.rules.map(() => new Condition());
  }
  interrupt() {
    this.candidate = null;
    for (const condition of this.conditions) condition.reset(this.latched);
  }
  force(row: TraceFrame) {
    this.candidate = null;
    this.latched = true;
    this.since = row.elapsed;
  }
  push(row: TraceFrame, read: (id: string) => number | null) {
    if (row.gap) this.interrupt();
    const rule = this.rule;
    const states = rule.rules.map((c, index) => {
      const value = read(c.channel);
      const state = this.conditions[index]?.evaluate(c, value, rule.hysteresis, this.latched) ?? null;
      if (c.op === "cross" && rule.rules.length === 1 && value !== null && state) {
        const side = Math.sign(value - c.low);
        if (side && this.crossSide && side !== this.crossSide) {
          this.latched = false;
          this.candidate = null;
        }
        if (side) this.crossSide = side;
      }
      return state;
    });
    const all = rule.logic === "all";
    const satisfied = states.includes(!all) ? !all : states.includes(null) ? null : all;
    if (satisfied !== true) {
      this.candidate = null;
      if (satisfied === false) this.latched = false;
      if (!this.latched) {
        rule.rules.forEach((c, index) => {
          if (["rise", "fall", "cross", "enter", "exit"].includes(c.op))
            this.conditions[index]?.releaseEdge();
        });
      }
      return;
    }
    if (this.latched) return;
    if (row.elapsed - this.since < rule.holdoff) {
      this.latched = true;
      return;
    }
    this.candidate ??= row;
    const a = this.candidate;
    const held = rule.unit === "ms" ? row.elapsed - a.elapsed : row.no - a.no + 1;
    if (held < rule.sustain) return;
    this.force(a);
    return a;
  }
}
