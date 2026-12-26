import type { TraceFrame } from "@mamep2026/application";
import type { Channel } from "./channels";

export interface EventNote {
  no: number;
  timestamp: number;
  channel: string;
  event: string;
  reason: string;
}
export class Journal {
  private events: EventNote[] = [];
  private frozen: EventNote[] | null = null;
  private saved = "";
  private version = 0;
  get notes() {
    return this.frozen ?? this.events;
  }
  get allNotes() {
    return [...new Set([...(this.frozen ?? []), ...this.events])];
  }
  record(no: number, event: string, channel = "", reason = "") {
    if (this.events.length >= 10000) this.events.splice(0, 1000);
    this.events.push({ no, timestamp: Date.now(), channel, event, reason });
  }
  change(previous: Channel[], next: Channel[], no: number) {
    for (const c of next) {
      const before = previous.find((other) => other.id === c.id);
      if (!before) this.record(no, "added", c.id);
      else if (before.enabled !== c.enabled) this.record(no, c.enabled ? "enabled" : "disabled", c.id);
    }
    if (
      previous.length !== next.length ||
      next.some((c, index) => {
        const before = previous[index];
        return (
          !before ||
          before.id !== c.id ||
          before.name !== c.name ||
          before.unit !== c.unit ||
          before.offset !== c.offset ||
          before.scale !== c.scale
        );
      })
    )
      this.version++;
  }
  freeze() {
    this.frozen = this.events.slice();
  }
  live() {
    this.frozen = null;
  }
  clear() {
    this.events = [];
    this.live();
    this.saved = "";
    this.version++;
  }
  token(task: string, first: number, last: number) {
    return [task, this.version, first, last].join(":");
  }
  confirm(token: string) {
    this.saved = token;
  }
  covered(task: string, total: number, length: number, frozen: readonly TraceFrame[] | null) {
    const first = Math.min(total - length + 1, frozen?.[0]?.no ?? Infinity);
    return !length || this.saved === this.token(task, first, total);
  }
}
