import {
  TraceBudget,
  TriggerGate,
  traceCapacity,
  traceReservation,
  triggerPlan,
  type TraceFrame,
} from "@mamep2026/application";
import { newRowId, type TraceProfile, type TraceTrigger } from "@mamep2026/domain";
import { traceProfiles } from "@mamep2026/workspace";
import type { Capture } from "../capture";
import { valueOfCell } from "../channels";
import { editProfile, openHistory } from "../registry";
import { archiveFile, type Archive, type TriggerInfo } from "../history/archive";
import { saveGroup } from "../csv";
import { useAppStore } from "../../../../state/app-store";
import { chooseTarget, captureName, type Target } from "./target";

export const traceBudget = new TraceBudget();
export type Shot = {
  info: TriggerInfo;
  name: string;
  task: string;
  profile: TraceProfile;
  rows: TraceFrame[];
  events: Archive["events"];
  state: "collecting" | "ready" | "saving" | "saved" | "failed" | "downloaded";
  bytes: number;
};
const point = ({ no, timestamp, elapsed }: TraceFrame) => ({ no, timestamp, elapsed });
function archive(shot: Shot): Archive {
  const { info, rows, profile, events } = shot;
  const first = rows[0],
    last = rows.at(-1);
  const axis = profile.axis;
  const range = first && last && first[axis] < last[axis] ? { start: first[axis], end: last[axis] } : null;
  return {
    profile,
    events,
    rows: rows.slice(),
    refs: [],
    clock: "wall",
    files: [],
    more: false,
    start: 0,
    incomplete: false,
    event: info,
    a: info.a.no,
    b: info.b.no,
    range,
  };
}
function serialize(shot: Shot) {
  const { a, b, range } = archive(shot);
  return archiveFile(
    {
      profile: shot.profile,
      rows: shot.rows,
      events: shot.events,
      taskId: shot.task,
      channels: shot.profile.channels,
      sheetId: "capture",
      format: "both",
      stats: false,
    },
    shot.name,
    { a, b, range, event: shot.info, clock: "wall" },
  );
}
const reason = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError"
    ? "cancelled"
    : error instanceof Error && ["space", "quota", "cancelled", "unavailable"].includes(error.message)
      ? error.message
      : "failed";
export class TriggerSession {
  private capture: Capture;
  private gate: TriggerGate | null = null;
  private target: Target | null = null;
  private series: TraceFrame[] = [];
  private serial = 0;
  private short = false;
  private requests = Promise.resolve();
  private abort = new AbortController();
  private armBytes = 0;
  private generation = 0;
  shots: Shot[] = [];
  error = "";
  rejected = 0;
  opening = false;
  manual = false;
  constructor(capture: Capture) {
    this.capture = capture;
  }
  get locked() {
    return !!this.gate || this.opening;
  }
  get failed() {
    return this.shots.some((s) => s.state === "failed");
  }
  get dirty() {
    return this.shots.some((s) => s.state !== "saved");
  }
  get saving() {
    return this.shots.some((s) => s.state === "saving");
  }
  get bytes() {
    return this.armBytes + this.shots.reduce((n, s) => n + s.bytes, 0);
  }
  get state() {
    if (this.failed) return "fault";
    if (this.opening) return "opening";
    if (this.shots.some((s) => s.state === "collecting")) return "post";
    if (this.gate?.candidate) return "checking";
    if (this.saving) return "saving";
    if (this.gate) return "armed";
    return this.shots.length ? "complete" : "idle";
  }
  estimate(rule: TraceTrigger) {
    const c = this.capture;
    const plan = triggerPlan(rule, c.config);
    const bytes = this.requiredBytes(plan.count);
    const { current, reservedMB } = c.memory;
    const mb = (2 * bytes + c.bytes + this.bytes) / 1048576;
    const valid =
      plan.count <= plan.capacity &&
      mb <= current.windowMB &&
      reservedMB + (2 * bytes) / 1048576 <= current.totalMB;
    return { ...plan, bytes, valid };
  }
  private reserve(extra = 0) {
    const c = this.capture;
    return traceBudget.reserve(
      c.id,
      c.bytes + this.bytes + extra,
      useAppStore.getState().host?.platform ?? "browser",
    );
  }
  async arm(rule: TraceTrigger, manual = false) {
    const c = this.capture,
      profile = c.profile,
      host = useAppStore.getState().host;
    if (this.locked || this.failed || this.saving || !profile || c.archive || !host || !c.active)
      return false;
    const plan = this.estimate(rule);
    if (
      !plan.valid ||
      !traceProfiles.safeParse([{ ...profile, trigger: rule }]).success ||
      !rule.rules.every((r) => c.channels.some((ch) => ch.id === r.channel && ch.enabled)) ||
      !this.reserve(plan.bytes)
    ) {
      this.error = "budget";
      c.refresh();
      return false;
    }
    this.armBytes = plan.bytes;
    this.opening = true;
    this.error = "";
    c.refresh();
    const generation = ++this.generation;
    try {
      const target = rule.mode === "repeat" && !manual ? await chooseTarget(host, profile) : null;
      if (generation !== this.generation || !c.active) {
        await target?.close();
        return false;
      }
      this.target = target;
      this.manual = manual;
      this.gate = new TriggerGate(rule);
      editProfile(c.id, { trigger: rule });
      return true;
    } catch (error) {
      if (generation === this.generation) this.error = reason(error);
      return false;
    } finally {
      if (generation === this.generation) {
        this.opening = false;
        if (!this.gate) {
          this.armBytes = 0;
          this.reserve();
        }
        c.refresh();
      }
    }
  }
  private start(a: TraceFrame) {
    const rule = this.gate?.rule;
    if (!rule) return;
    const plan = triggerPlan(rule, this.capture.config);
    const history = this.capture.history;
    const recent = plan.timed
      ? history.recent(history.length, a.elapsed - plan.before)
      : history.recent(plan.left + 1);
    this.short = plan.timed
      ? a.elapsed - (recent[0]?.elapsed ?? a.elapsed) < plan.before
      : recent.length <= plan.left;
    this.series = recent.filter((row) =>
      plan.timed ? a.elapsed - row.elapsed <= plan.before : a.no - row.no <= plan.before,
    );
  }
  private confirm(a: TraceFrame, b: TraceFrame, forced = false) {
    const c = this.capture,
      rule = this.gate?.rule,
      profile = c.profile;
    if (!rule || !profile) return;
    const plan = this.estimate(rule);
    const rows = this.series;
    this.series = [];
    const first = rows[0] ?? a;
    const short = this.short;
    const ordinal = ++this.serial;
    const bytes = Math.max(plan.bytes, this.requiredBytes(rows.length));
    if (this.shots.length >= 100 || !this.reserve(bytes)) {
      this.rejected++;
      this.error = "budget";
      c.journal.record(b.no, "trigger-rejected");
      return;
    }
    const info = {
      ordinal,
      forced,
      short,
      partial: false,
      a: point(a),
      b: point(b),
      first: first.no,
      last: b.no,
      expectedBefore: plan.before,
      expectedAfter: plan.after,
      timed: plan.timed,
    };
    const shot: Shot = {
      info,
      rows,
      bytes,
      task: "capture-" + newRowId(),
      profile: { ...profile, trigger: rule, channels: c.channels.slice() },
      name: captureName(profile.name, info),
      events: [],
      state: "collecting",
    };
    this.shots.unshift(shot);
    c.journal.record(a.no, "trigger-A", "", String(ordinal));
    c.journal.record(b.no, "trigger-B", "", String(ordinal));
    if (this.done(shot, b)) this.finish(shot, false);
  }
  private done({ info }: Shot, row: TraceFrame) {
    return (info.timed ? row.elapsed - info.a.elapsed : row.no - info.a.no) >= info.expectedAfter;
  }
  private finish(shot: Shot, partial: boolean) {
    shot.info.partial = partial;
    shot.events = this.capture.journal.allNotes.filter(
      (e) => e.no >= shot.info.first && e.no <= shot.info.last,
    );
    shot.state = "ready";
    if (this.target) this.queue(shot, this.target);
    if (shot.profile.trigger?.mode === "once" && !partial) this.capture.stop();
  }
  push(row: TraceFrame) {
    if (!this.gate) return;
    if (row.gap) this.interrupt();
    for (const shot of this.shots) {
      if (shot.state !== "collecting") continue;
      if (!this.extend(shot)) {
        this.finish(shot, true);
        continue;
      }
      shot.rows.push(row);
      shot.info.last = row.no;
      if (this.done(shot, row)) this.finish(shot, false);
    }
    const gate = this.gate;
    if (
      !gate ||
      this.failed ||
      (gate.rule.mode === "once" && this.shots.some((s) => s.state === "collecting"))
    )
      return;
    const accepted = gate.push(row, (id) => {
      const channel = this.capture.channels.find((c) => c.id === id);
      return channel ? valueOfCell(channel, row.cells.get(id)) : null;
    });
    const a = accepted ?? gate.candidate;
    if (!a) {
      this.series = [];
      return;
    }
    if (a === row) this.start(row);
    else this.series.push(row);
    const extra = this.requiredBytes(this.series.length) - this.armBytes;
    if (extra > 0 && !this.reserve(extra)) {
      this.rejected++;
      this.error = "budget";
      this.capture.journal.record(row.no, "trigger-rejected");
      gate.force(row);
      this.series = [];
      return;
    }
    if (extra > 0) this.armBytes += extra;
    if (accepted) this.confirm(accepted, row);
  }
  private requiredBytes(count: number) {
    return 4096 + count * (this.capture.bytes / (2 * traceCapacity(this.capture.config)) + 32);
  }
  private extend(shot: Shot) {
    const extra = this.requiredBytes(shot.rows.length + 1) - shot.bytes;
    if (extra <= 0) return true;
    if (!this.reserve(extra)) {
      this.error = "budget";
      return false;
    }
    shot.bytes += extra;
    return true;
  }
  get canForce() {
    return (
      !!this.gate &&
      !this.failed &&
      this.capture.active &&
      !!this.capture.history.last &&
      !(this.gate.rule.mode === "once" && this.shots.some((s) => s.state === "collecting"))
    );
  }
  force() {
    const row = this.capture.history.last;
    if (!row || !this.canForce) return;
    this.gate?.force(row);
    this.start(row);
    this.confirm(row, row, true);
    this.capture.refresh();
  }
  interrupt() {
    this.gate?.interrupt();
    this.series = [];
    for (const shot of this.shots) if (shot.state === "collecting") this.finish(shot, true);
  }
  disarm() {
    this.generation++;
    this.opening = false;
    this.gate = null;
    this.interrupt();
    this.armBytes = 0;
    this.reserve();
    const target = this.target;
    this.target = null;
    if (target)
      this.requests = this.requests
        .then(() => target.close())
        .catch(() => {
          this.error = "failed";
          this.capture.refresh();
        });
    this.capture.refresh();
  }
  private queue(shot: Shot, target: Target) {
    const signal = this.abort.signal;
    shot.state = "saving";
    this.requests = this.requests.then(async () => {
      if (signal.aborted) return;
      if (this.failed) {
        shot.state = "ready";
        this.capture.refresh();
        return;
      }
      try {
        await target.write(shot.name, serialize(shot).content, signal);
        shot.state = "saved";
      } catch (error) {
        if (!signal.aborted) {
          shot.state = "failed";
          this.error = reason(error);
          this.disarm();
        }
      } finally {
        if (!signal.aborted) this.capture.refresh();
      }
    });
  }
  open(shot: Shot) {
    const c = this.capture;
    const { current, reservedMB } = c.memory;
    const bytes = traceReservation(
      { ...shot.profile.config, unit: "points", limit: shot.rows.length },
      shot.profile.channels,
    );
    try {
      if (bytes / 1048576 > Math.min(current.windowMB, current.totalMB - reservedMB)) throw RangeError();
      openHistory(archive(shot), c.sheetId);
    } catch {
      this.error = "budget";
      c.refresh();
    }
  }
  async save(shot: Shot) {
    const host = useAppStore.getState().host;
    if (!host || shot.state === "saving" || shot.state === "collecting") return;
    const previous = shot.state;
    const signal = this.abort.signal;
    shot.state = "saving";
    this.capture.refresh();
    try {
      const file = serialize(shot);
      const result = host.saveTraceGroup
        ? await host.saveTraceGroup([file], signal)
        : await saveGroup(host, [file], host.platform === "browser" || host.platform === "winform", signal);
      if (signal.aborted) return;
      if (result.state === "cancel") {
        shot.state = previous;
        return;
      }
      if (result.state === "failed") throw Error("failed");
      shot.state = result.state === "downloaded" ? "downloaded" : "saved";
      this.error = "";
    } catch (error) {
      shot.state = "failed";
      this.error = reason(error);
      this.disarm();
    } finally {
      if (!signal.aborted) this.capture.refresh();
    }
  }
  remove(shot: Shot) {
    if (shot.state === "collecting" || shot.state === "saving") return;
    this.shots = this.shots.filter((s) => s !== shot);
    this.reserve();
    if (!this.failed) this.error = "";
    this.capture.refresh();
  }
  reset() {
    this.abort.abort();
    this.abort = new AbortController();
    this.shots = [];
    this.rejected = 0;
    this.error = "";
    this.disarm();
  }
}
