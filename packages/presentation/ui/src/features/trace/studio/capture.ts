import { TriggerSession, traceBudget as budget } from "./trigger/session";
import { archived, editProfile } from "./registry";
import type { Archive } from "./history/archive";
import { Search } from "./history/search";
import { Recorder } from "./history/recorder";
import { Journal } from "./journal";
import { registerCapture } from "./protection";
import type { TraceProfile, RegisterRow, RegisterSheet, SheetId, TraceRound } from "@mamep2026/domain";
import {
  TraceHistory,
  traceReservation,
  traceCapacity,
  type TraceLimits,
  planTraceReads,
  traceCells,
  type TraceCapacity,
} from "@mamep2026/application";
import { useAppStore } from "../../../state/app-store";
import type { AppHost } from "../../../host/host";
import { requestRouteForSheet, sheetRouteError } from "../../../host/request-route";
import { sameTriggerSources, available, appendChannels, decode, matches, type Channel } from "./channels";
import { alreadyAdded, CHANNEL_LIMIT } from "../trace-availability";

let serial = 0;
function connection(host: AppHost, sheet: RegisterSheet) {
  const settings = { ...host.getCommProperties(), connectionState: undefined };
  return JSON.stringify([settings, requestRouteForSheet(host, sheet)]);
}
export class Capture {
  readonly history = new TraceHistory();
  channels: Channel[] = [];
  config: TraceCapacity;
  status: "ready" | "running" | "paused" | "stopped" | "waiting" = "ready";
  error = "";
  interval = 0;
  actual: number | null = null;
  private currentHost: AppHost | null = null;
  private listeners = new Set<() => void>();
  private revision = 0;
  private frame: number | undefined;
  private endTimer: number | undefined;
  taskId = "";
  readonly journal = new Journal();
  readonly archive: Archive | undefined;
  readonly trigger = new TriggerSession(this);
  readonly search = new Search();
  readonly recorder = new Recorder(this, () => this.emit());
  get dirty() {
    if (this.archive) return false;
    if (this.trigger.dirty) return true;
    const h = this.history;
    const first = Math.min(h.total - h.length + 1, h.isFrozen ? (h.view[0]?.no ?? Infinity) : Infinity);
    if (this.recorder.covers(this.taskId, first, h.total)) return false;
    return !this.journal.covered(this.taskId, h.total, h.length, h.isFrozen ? h.view : null);
  }
  get profile() {
    return archived(this.id)?.profile ?? this.sheet?.traceProfiles?.find((p) => p.id === this.id);
  }
  private generation = 0;
  private previousConnection = "";
  private elapsed = 0;
  private origin = 0;
  private unsubscribe: (() => void) | undefined;
  private pending = false;
  private gap = false;
  private nextColor = 0;
  private signature = "";
  readonly id: string;
  readonly sheetId: SheetId;
  constructor(id: string, sheetId: SheetId, profile: TraceProfile) {
    this.channels = profile.channels;
    this.config = profile.config;
    this.nextColor = 1 + Math.max(-1, ...this.channels.map((c) => c.color));
    if (profile.channels.length) this.status = "stopped";
    this.id = id;
    this.sheetId = sheetId;
    this.archive = archived(id)?.archive;
    if (this.archive) {
      this.taskId = this.archive.refs[0]?.taskId ?? id;
      this.config = {
        ...this.config,
        unit: "points",
        limit: this.archive.rows.length,
      };
      this.history.restore(this.archive.rows);
    }
  }
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };
  refresh() {
    this.emit();
  }
  snapshot = () => this.revision;
  private emit = () => {
    this.revision++;
    for (const listener of this.listeners) listener();
  };
  get sheet() {
    if (this.archive) return undefined;
    return useAppStore.getState().workspace.sheets.find((s) => s.sheetId === this.sheetId);
  }
  get bytes() {
    return traceReservation(this.config, this.channels);
  }
  get memory() {
    return {
      ...budget.limits(useAppStore.getState().host?.platform ?? "browser"),
      reservedMB: budget.total / 1048576,
      usedMB: (this.history.retainedFrames * this.bytes) / (2 * traceCapacity(this.config) * 1048576),
    };
  }
  get active() {
    return this.status === "running";
  }
  get blocked() {
    if (this.archive) return "historical";
    const state = useAppStore.getState();
    const sheet = this.sheet;
    if (!state.host || state.connectionState !== "connected") return "offline";
    if (!sheet || state.unavailablePluginSheetIds.has(this.sheetId) || sheetRouteError(state.host, sheet))
      return "missing";
    return this.sources(sheet).length ? "" : "noActive";
  }
  private sources(sheet: RegisterSheet) {
    const rows = new Map(sheet.rows.map((r) => [String(r.rowId), r]));
    return this.channels.filter((c) => {
      const row = rows.get(c.rowId);
      return (
        c.enabled && row && matches(c, row) && available(sheet, row, useAppStore.getState().dataTypeResolver)
      );
    });
  }
  mount() {
    if (this.archive) {
      this.reserve(this.config, this.channels);
      return () => {
        budget.release(this.id);
      };
    }
    const release = registerCapture(this);
    this.reserve(this.config, this.channels);
    const detach = useAppStore.subscribe((state, prev) => {
      if (!this.active && this.status !== "waiting") return;
      if (state.connectionState !== prev.connectionState || state.host !== prev.host) {
        if (this.active) {
          this.pause();
          if (["interrupted", "reconnecting", "reconnect-waiting"].includes(state.connectionState)) {
            this.status = "waiting";
            this.journal.record(this.history.total, "disconnected");
            const timeout = this.profile?.waitSeconds;
            if (timeout) this.endTimer = window.setTimeout(() => this.stop(), timeout * 1000);
            this.emit();
          }
        }
        if (this.status === "waiting" && state.connectionState === "disconnected") this.pause();
        if (this.status === "waiting" && state.connectionState === "connected" && state.host && this.sheet) {
          this.cancel();
          this.status = "paused";
          if (
            !this.blocked &&
            this.previousConnection === connection(state.host, this.sheet) &&
            this.signature ===
              this.sources(this.sheet)
                .map((c) => c.id)
                .join("|")
          ) {
            this.journal.record(this.history.total + 1, "reconnected");
            this.play();
          } else {
            this.error = "changed";
            this.emit();
          }
        }
      } else if (
        this.active &&
        (state.workspace.sheets !== prev.workspace.sheets ||
          state.dataTypeResolver !== prev.dataTypeResolver ||
          state.unavailablePluginSheetIds !== prev.unavailablePluginSheetIds)
      ) {
        const sheet = this.sheet;
        const old = prev.workspace.sheets.find((s) => s.sheetId === this.sheetId);
        if (
          sheet &&
          old &&
          sheet.rows === old.rows &&
          state.dataTypeResolver === prev.dataTypeResolver &&
          state.unavailablePluginSheetIds === prev.unavailablePluginSheetIds &&
          state.host &&
          this.previousConnection === connection(state.host, sheet)
        )
          return;
        if (
          !sheet ||
          this.blocked ||
          !state.host ||
          this.previousConnection !== connection(state.host, sheet)
        ) {
          this.pause();
          this.error = "changed";
          this.emit();
        } else if (
          this.signature !==
            this.sources(sheet)
              .map((c) => c.id)
              .join("|") ||
          state.dataTypeResolver !== prev.dataTypeResolver
        ) {
          this.restart(true);
        }
      }
    });
    return () => {
      detach();
      release();
      this.trigger.reset();
      this.recorder.stop(true);
      this.cancel();
      budget.release(this.id);
    };
  }
  private cancel() {
    this.generation = ++serial;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    const host = this.currentHost;
    this.currentHost = null;
    host?.traceStop(this.id);
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    if (this.endTimer !== undefined) window.clearTimeout(this.endTimer);
    this.endTimer = undefined;
    this.pending = false;
  }
  private reserve(config: TraceCapacity, channels: Channel[], limits?: TraceLimits) {
    if (
      !budget.reserve(
        this.id,
        traceReservation(config, channels) + this.trigger.bytes,
        useAppStore.getState().host?.platform ?? "browser",
        limits,
      )
    ) {
      this.error = "budget";
      this.emit();
      return false;
    }
    this.error = "";
    return true;
  }
  configure(next: TraceCapacity, limits?: TraceLimits) {
    if (this.trigger.locked) return false;
    if (
      !Number.isInteger(next.interval) ||
      next.interval < 1 ||
      next.interval > 60000 ||
      !Number.isSafeInteger(next.limit) ||
      next.limit < 1 ||
      next.limit > 10000000
    )
      return false;
    if (
      this.history.length &&
      (next.unit !== this.config.unit ||
        next.limit !== this.config.limit ||
        next.mode !== this.config.mode ||
        (next.unit === "seconds" && next.interval !== this.config.interval))
    )
      return false;
    if (!this.reserve(next, this.channels, limits)) return false;
    const changed = next.interval !== this.config.interval;
    this.config = next;
    editProfile(this.id, { config: next });
    this.pending ||= this.active && changed;
    this.emit();
    return true;
  }
  add(rows: RegisterRow[], replace?: Channel) {
    const sheet = this.sheet;
    if (this.trigger.locked || !sheet || rows.length + this.channels.length > CHANNEL_LIMIT) return false;
    const resolver = useAppStore.getState().dataTypeResolver;
    if (
      new Set(rows.map((r) => r.rowId)).size !== rows.length ||
      rows.some(
        (row) =>
          !sheet.rows.includes(row) || alreadyAdded(this.channels, row) || !available(sheet, row, resolver),
      )
    )
      return false;
    const previous = this.channels.map((c) => (c === replace ? { ...c, enabled: false } : c));
    const channels = appendChannels(sheet, previous, rows, this.nextColor);
    if (!this.reserve(this.config, channels)) return false;
    this.nextColor += rows.length;
    this.journal.change(this.channels, channels, this.history.total + 1);
    this.channels = channels;
    editProfile(this.id, { channels });
    this.pending = this.active;
    this.emit();
    return true;
  }
  update(channels: Channel[]) {
    if (this.trigger.locked && !sameTriggerSources(this.channels, channels)) return;
    const removed = this.channels.filter((c) => !channels.some((other) => other.id === c.id));
    const changed =
      removed.length || channels.some((c, index) => this.channels[index]?.enabled !== c.enabled);
    for (const c of removed) this.history.removeChannel(c.id);
    this.journal.change(this.channels, channels, this.history.total + 1);
    this.channels = channels;
    editProfile(this.id, { channels });
    if (removed.length) this.reserve(this.config, channels);
    if (changed && this.active) this.restart(true);
    this.emit();
  }
  freeze() {
    if (!this.history.isFrozen && this.history.length) {
      this.history.freeze();
      this.journal.freeze();
      this.emit();
    }
  }
  live() {
    this.history.live();
    this.journal.live();
    this.emit();
  }
  pause() {
    this.trigger.interrupt();
    if (!this.active && this.status === "stopped") return;
    this.journal.record(this.history.total, "pause");
    this.recorder.flush();
    if (this.active) this.elapsed += performance.now() - this.origin;
    this.cancel();
    this.status = "paused";
    this.emit();
  }
  stop() {
    this.trigger.disarm();
    this.recorder.stop();
    this.search.stop();
    this.cancel();
    this.status = "stopped";
    this.emit();
  }
  clear() {
    this.trigger.reset();
    this.search.clear();
    this.recorder.stop();
    const wasActive = this.active;
    this.cancel();
    this.history.clear();
    this.journal.clear();
    this.elapsed = 0;
    this.gap = false;
    this.actual = null;
    this.interval = 0;
    this.taskId = this.id + "-" + Date.now() + "-" + ++serial;
    if (wasActive) this.begin();
    this.emit();
  }
  play() {
    if (this.blocked || !this.reserve(this.config, this.channels)) return;
    if (this.status === "ready" || this.status === "stopped") this.clear();
    this.gap = this.history.length > 0;
    if (this.history.length) this.journal.record(this.history.total + 1, "resume");
    this.begin();
  }
  private restart(gap: boolean) {
    if (gap) {
      this.trigger.interrupt();
      if (!this.active) return;
    }
    this.elapsed += performance.now() - this.origin;
    this.cancel();
    this.gap = gap;
    this.begin();
  }
  private begin() {
    const { host, dataTypeResolver } = useAppStore.getState();
    const sheet = this.sheet;
    if (!host || !sheet || this.blocked) {
      this.status = "paused";
      this.emit();
      return;
    }
    const { interval, mode, limit, unit } = this.config;
    const durationMs = mode === "single" && unit === "seconds" ? limit * 1000 - this.elapsed : undefined;
    const rounds = mode === "single" && unit === "points" ? limit - this.history.total : undefined;
    if ((durationMs ?? 1) <= 0 || (rounds ?? 1) <= 0) {
      this.stop();
      return;
    }
    const sources = this.sources(sheet);
    this.signature = sources.map((c) => c.id).join("|");
    const route = requestRouteForSheet(host, sheet);
    const blocks = planTraceReads(
      sources,
      !route.addressTransform?.enabled &&
        !sheet.addressLayout &&
        ["holding-register", "input-register", "coil", "discrete-input"].includes(sheet.type),
    );
    const first = blocks[0]?.read;
    if (!first) return;
    this.generation = ++serial;
    const generation = this.generation;
    this.previousConnection = connection(host, sheet);
    this.currentHost = host;
    this.origin = performance.now();
    this.status = "running";
    this.interval = interval;
    this.error = "";
    let expected = 1;
    let instance: string | undefined;
    this.unsubscribe = host.subscribeTraceSample((round) => {
      if (
        !("blocks" in round) ||
        this.generation !== generation ||
        !this.active ||
        round.key !== this.id ||
        round.generation !== generation ||
        round.sheetId !== this.sheetId ||
        round.taskId !== this.taskId ||
        round.sequence !== expected ||
        (instance && round.connectionId !== instance) ||
        JSON.stringify(round.route) !== JSON.stringify(route)
      )
        return;
      if (round.expired) {
        this.stop();
        return;
      }
      const cells = traceCells(round, blocks, (id, words) => {
        const channel = sources.find((c) => c.id === id);
        return channel ? decode(channel, words, dataTypeResolver) : null;
      });
      if (!cells) return;
      expected++;
      instance = round.connectionId;
      this.append(round, cells);
    });
    host.traceStart(this.id, first.address, interval, first.quantity, route, {
      sheetId: this.sheetId,
      rowId: first.rowId,
      generation,
      plan: {
        version: 1,
        taskId: this.taskId,
        reads: blocks.map((b) => b.read),
        durationMs,
        rounds,
      },
    });
    this.emit();
  }
  private append(round: TraceRound, cells: NonNullable<ReturnType<typeof traceCells>>) {
    const elapsed = this.elapsed + round.elapsed;
    const previous = this.history.last;
    this.actual = previous && !this.gap && !round.resumed ? elapsed - previous.elapsed : null;
    this.history.append(
      {
        elapsed,
        timestamp: round.timestamp,
        duration: round.duration,
        gap: this.gap || !!round.resumed,
        cells,
      },
      this.config,
    );
    this.gap = false;
    if (round.interval !== this.interval)
      this.journal.record(this.history.total, "interval", "", String(round.interval));
    this.interval = round.interval;
    const row = this.history.last;
    if (row) {
      this.search.push(row);
      this.recorder.push(row);
      this.trigger.push(row);
      if (!this.active) return;
    }
    if (round.last) {
      const left = this.config.unit === "seconds" ? this.config.limit * 1000 - elapsed - round.duration : 0;
      if (left <= 0) {
        this.stop();
        return;
      }
      this.endTimer = window.setTimeout(() => this.stop(), left);
    } else if (this.pending) {
      this.restart(false);
      return;
    }
    if (this.frame === undefined)
      this.frame = requestAnimationFrame(() => {
        this.frame = undefined;
        this.emit();
      });
  }
}
