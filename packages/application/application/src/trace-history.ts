import type { TraceRead, TraceRound } from "@mamep2026/domain";

export interface TraceSource extends TraceRead {
  id: string;
}
export interface TraceCapacity {
  interval: number;
  limit: number;
  unit: "points" | "seconds";
  mode: "continuous" | "single";
}
export interface TraceCell {
  words: readonly number[];
  numeric: number | null;
  requestId: string;
  error?: string | undefined;
}
export interface TraceFrame {
  no: number;
  timestamp: number;
  elapsed: number;
  duration: number;
  gap: boolean;
  cells: ReadonlyMap<string, TraceCell>;
}

/** Each entry is one sequential request and its original channel slices. */
export function planTraceReads(sources: readonly TraceSource[], merge: boolean) {
  const blocks: { read: TraceRead; channels: TraceSource[] }[] = [];
  for (const source of [...sources].sort((a, b) => a.address - b.address)) {
    const { address, quantity, rowId } = source;
    const tail = blocks.at(-1);
    if (
      merge &&
      tail &&
      address <= tail.read.address + tail.read.quantity &&
      address + quantity - tail.read.address <= 125
    ) {
      tail.read.quantity = Math.max(tail.read.quantity, address + quantity - tail.read.address);
      tail.channels.push(source);
    } else blocks.push({ read: { address, quantity, rowId }, channels: [source] });
  }
  return blocks;
}

export function traceCapacity(config: TraceCapacity) {
  return config.unit === "points" ? config.limit : Math.ceil((config.limit * 1000) / config.interval) + 1;
}

/** Reserve both live and frozen storage, including per-cell request and status data. */
export function traceReservation(config: TraceCapacity, channels: readonly TraceSource[]) {
  if (!channels.length) return 0;
  const bytesPerRound = 224 + channels.reduce((sum, c) => sum + 200 + 8 * c.quantity, 0);
  return 2 * traceCapacity(config) * bytesPerRound;
}
const megabyte = 1024 * 1024;
export interface TraceLimits {
  windowMB: number;
  totalMB: number;
}
export class TraceBudget {
  private readonly reserved = new Map<string, number>();
  private custom?: TraceLimits;
  limits(platform: string) {
    const windowMB = platform === "android" ? 64 : platform === "browser" ? 128 : 256;
    const max = platform === "android" ? 128 : platform === "browser" ? 512 : 1024;
    const defaults = { windowMB, totalMB: windowMB * 2 };
    return { defaults, max, current: this.custom ?? defaults };
  }
  get total() {
    return [...this.reserved.values()].reduce((sum, n) => sum + n, 0);
  }
  reserve(id: string, bytes: number, platform: string, limits?: TraceLimits) {
    const { current, max } = this.limits(platform);
    const { windowMB, totalMB } = limits ?? current;
    const limit = windowMB * megabyte;
    if (
      windowMB > totalMB ||
      !Number.isInteger(windowMB) ||
      windowMB < 16 ||
      windowMB > max ||
      !Number.isInteger(totalMB) ||
      totalMB < 32 ||
      totalMB > 2 * max ||
      [...this.reserved].some(([key, size]) => key !== id && size > limit) ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      bytes > limit ||
      this.total - (this.reserved.get(id) ?? 0) + bytes > totalMB * megabyte
    )
      return false;
    this.reserved.set(id, bytes);
    if (limits) this.custom = { ...limits };
    return true;
  }
  release(id: string) {
    this.reserved.delete(id);
  }
}

export function traceCells(
  round: TraceRound,
  plan: ReturnType<typeof planTraceReads>,
  decode: (id: string, words: number[]) => number | null,
) {
  if (round.blocks.length !== plan.length) return null;
  const cells = new Map<string, TraceCell>();
  for (const [index, { read, channels }] of plan.entries()) {
    const block = round.blocks[index];
    if (
      !block ||
      block.address !== read.address ||
      block.quantity !== read.quantity ||
      block.rowId !== read.rowId ||
      block.words.length !== (block.error ? 0 : read.quantity)
    )
      return null;
    for (const channel of channels) {
      const offset = channel.address - read.address;
      const words = block.words.slice(offset, offset + channel.quantity);
      const numeric = block.error ? null : decode(channel.id, words);
      cells.set(channel.id, {
        requestId: block.requestId,
        words,
        numeric,
        error: block.error ?? (numeric === null ? "INVALID_VALUE" : undefined),
      });
    }
  }
  return cells;
}

/** The live ring overwrites slots, never an object retained by a frozen view. */
export class TraceHistory {
  private slots: TraceFrame[] = [];
  private head = 0;
  private count = 0;
  private capacity = 1;
  private snapshot: readonly TraceFrame[] | null = null;
  private frozen: readonly TraceFrame[] | null = null;
  total = 0;
  get isFrozen() {
    return this.frozen !== null;
  }
  get length() {
    return this.count;
  }
  get retainedFrames() {
    if (this.frozen === this.slots) return this.count;
    const first = this.total - this.count + 1;
    const oldest = this.frozen?.[0]?.no ?? first;
    return this.count + Math.min(this.frozen?.length ?? 0, first - oldest);
  }
  get last() {
    return this.slots[(this.head + this.count - 1) % this.capacity];
  }
  get view() {
    return this.frozen ?? this.liveRows;
  }
  recent(count: number, since = -Infinity) {
    const result: TraceFrame[] = [];
    for (let i = this.count - 1; i >= Math.max(0, this.count - count); i--) {
      const frame = this.slots[(this.head + i) % this.capacity];
      if (!frame) break;
      result.push(frame);
      if (frame.elapsed <= since) break;
    }
    return result.reverse();
  }
  get liveRows() {
    if (!this.snapshot) {
      const data: TraceFrame[] = [];
      for (let offset = 0; offset < this.count; offset++) {
        const frame = this.slots[(this.head + offset) % this.capacity];
        if (frame) data.push(frame);
      }
      this.snapshot = Object.freeze(data);
    }
    return this.snapshot;
  }
  freeze() {
    this.frozen = this.view;
  }
  live() {
    this.frozen = null;
  }
  clear() {
    this.slots = [];
    this.count = this.head = this.total = 0;
    this.snapshot = this.frozen = null;
  }
  restore(rows: TraceFrame[]) {
    this.clear();
    this.slots = rows;
    this.total = this.count = this.capacity = rows.length;
    this.snapshot = this.frozen = rows;
  }
  removeChannel(id: string) {
    const remove = (frame: TraceFrame) => {
      const cells = new Map(frame.cells);
      cells.delete(id);
      return { ...frame, cells };
    };
    this.slots = this.slots.map(remove);
    this.frozen = this.frozen?.map(remove) ?? null;
    this.snapshot = null;
  }
  append(frame: Omit<TraceFrame, "no">, config: TraceCapacity) {
    const capacity = traceCapacity(config);
    if (this.capacity !== capacity) {
      if (this.count) throw new RangeError("Clear the trace before changing its capacity");
      this.capacity = capacity;
    }
    if (config.unit === "seconds") {
      const cutoff = frame.elapsed - config.limit * 1000;
      while (this.count && (this.slots[this.head]?.elapsed ?? Infinity) <= cutoff) {
        this.head = (this.head + 1) % capacity;
        this.count--;
      }
    }
    this.slots[(this.head + this.count) % capacity] = {
      ...frame,
      no: ++this.total,
    };
    if (this.count === capacity) this.head = (this.head + 1) % capacity;
    else this.count++;
    this.snapshot = null;
  }
}
