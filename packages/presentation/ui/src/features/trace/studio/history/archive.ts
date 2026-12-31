import { channelLayout, plotPatch } from "../plot-layout";
import { z } from "zod";
import { traceProfiles } from "@mamep2026/workspace";
import type { TraceFrame } from "@mamep2026/application";
import type { TraceProfile } from "@mamep2026/domain";
import type { TraceSource } from "@mamep2026/platform-api";
import type { EventNote } from "../journal";
import type { ExportSource } from "../csv";

const id = z.string().min(1).max(512);
const serial = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.number().min(-8640000000000000).max(8640000000000000);
const channel = z.string().max(200);
const profileSchema = z
  .unknown()
  .transform((p) => traceProfiles.parse([p])[0])
  .pipe(z.custom<TraceProfile>((p) => !!p));
const point = z.object({ no: serial, timestamp: date, elapsed: z.number().nonnegative() });
const triggerInfo = z.object({
  ordinal: serial,
  forced: z.boolean(),
  partial: z.boolean(),
  short: z.boolean(),
  a: point,
  b: point,
  first: serial,
  last: serial,
  expectedBefore: z.number().nonnegative(),
  expectedAfter: z.number().nonnegative(),
  timed: z.boolean(),
});
export type TriggerInfo = z.infer<typeof triggerInfo>;
const marks = z.object({
  event: triggerInfo.optional(),
  a: serial.nullable(),
  b: serial.nullable(),
  range: z
    .object({ start: z.number(), end: z.number() })
    .refine((r) => r.end > r.start && Number.isFinite(r.end - r.start))
    .nullable(),
  clock: z.enum(["wall", "relative", "no"]),
});
const reference = z.object({ taskId: id, fileId: id, name: id, segment: serial });
const header = marks.extend({
  kind: z.literal("MTRACE"),
  version: z.literal(1),
  taskId: id,
  fileId: id,
  segment: serial,
  profile: profileSchema,
});
const manifest = marks.extend({
  kind: z.literal("MVIEW"),
  version: z.literal(1),
  start: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  length: serial.max(100000),
  refs: z.array(reference).min(1).max(512),
  profile: profileSchema,
});
const cell = z.tuple([
  channel,
  z.object({
    words: z.array(z.number().int().min(0).max(65535)).max(125),
    numeric: z.number().nullable(),
    requestId: z.string().max(1024),
    error: z.string().max(4096).optional(),
  }),
]);
const data = z.object({
  rows: z
    .array(
      z.tuple([
        serial,
        date,
        z.number().nonnegative(),
        z.number().nonnegative(),
        z.boolean(),
        z.array(cell).max(32),
      ]),
    )
    .max(128),
  events: z
    .array(z.object({ no: serial, timestamp: date, channel, event: id, reason: z.string().max(4096) }))
    .max(10000),
});
export type Marks = z.infer<typeof marks>;
export type Reference = z.infer<typeof reference>;
export type Archive = Marks & {
  profile: TraceProfile;
  rows: TraceFrame[];
  events: EventNote[];
  refs: Reference[];
  incomplete: boolean;
  files: readonly TraceSource[];
  issues?: string;
  start: number;
  more: boolean;
  mapping?: import("./import-csv").Mapping;
};
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const MAX = 4 * 1024 * 1024;
function checksum(bytes: Uint8Array) {
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
// Each directory entry precedes its block. Fixed-width fields permit skipping the payload.
function block(kind: string, body: unknown, first = 0, count = 0) {
  const json = JSON.stringify(body);
  const bytes = encoder.encode(json);
  if (bytes.length > MAX) throw RangeError("Block too large");
  const prefix = [kind, bytes.length, first, count].map((v) => String(v).padStart(16, "0")).join(" ");
  return prefix + " " + checksum(bytes) + checksum(encoder.encode(prefix)) + "\n" + json + "\n";
}
const HEADER = 85;
export class Segment {
  private blocks = 0;
  private count = 0;
  private last = "";
  private fileId: string;
  private segment: number;
  constructor(fileId: string, segment: number) {
    this.fileId = fileId;
    this.segment = segment;
  }
  encode(source: ExportSource, view: Marks) {
    const { rows, channels, profile, taskId } = source;
    const ids = new Set(channels.map((c) => c.id));
    const selected =
      channels === profile.channels
        ? profile
        : {
            ...profile,
            channels,
            ...plotPatch(profile, channelLayout(profile, channels) ?? []),
          };
    const config = JSON.stringify({ ...view, profile: selected });
    const first = rows[0]?.no ?? 0,
      last = rows.at(-1)?.no ?? 0;
    let text = "";
    if (this.last !== config) {
      text += block(this.last ? "C" : "H", {
        kind: "MTRACE",
        version: 1,
        taskId,
        fileId: this.fileId,
        segment: this.segment,
        ...view,
        profile: selected,
      });
      this.last = config;
    }
    const events = source.events.filter(
      (e) => e.no >= first && e.no <= last && (!e.channel || ids.has(e.channel)),
    );
    for (let i = 0; i < rows.length; i += 64) {
      const part = rows.slice(i, i + 64);
      const low = part[0]?.no ?? 0,
        high = part.at(-1)?.no ?? 0;
      text += block(
        "D",
        {
          rows: part.map((r) => [
            r.no,
            r.timestamp,
            r.elapsed,
            r.duration,
            r.gap,
            [...r.cells].filter(([key]) => ids.has(key)),
          ]),
          events: events.filter((e) => e.no >= low && e.no <= high),
        },
        low,
        part.length,
      );
      this.blocks++;
      this.count += part.length;
      if (text.length > 32 * 1024 * 1024) throw RangeError("Export too large");
    }
    return text;
  }
  end() {
    return block("I", { blocks: this.blocks, count: this.count, fileId: this.fileId });
  }
}
export function archiveFile(source: ExportSource, base: string, view: Marks, refs?: Reference[], start = 0) {
  const writer = new Segment(base, 1);
  const content = refs
    ? JSON.stringify(
        manifest.parse({
          kind: "MVIEW",
          version: 1,
          ...view,
          refs,
          start,
          length: source.rows.length,
          profile: source.profile,
        }),
      )
    : writer.encode(source, view) + writer.end();
  return {
    suggestedName: base + (refs ? ".mview" : ".mtrace"),
    mimeType: "application/octet-stream",
    content,
  };
}
async function readView(file: TraceSource) {
  if (file.size > MAX) throw RangeError();
  return manifest.parse(JSON.parse(decoder.decode(await file.read(0, file.size))));
}
class Reader {
  private buffer = new Uint8Array(0);
  private base = 0;
  pos = 0;
  readonly file: TraceSource;
  readonly signal: AbortSignal;
  constructor(file: TraceSource, signal: AbortSignal) {
    this.file = file;
    this.signal = signal;
  }
  async next(length: number) {
    this.signal.throwIfAborted();
    if (this.pos + length > this.file.size) throw Error("Short read");
    if (this.pos < this.base || this.pos + length > this.base + this.buffer.length) {
      this.base = this.pos;
      this.buffer = new Uint8Array(
        await this.file.read(this.pos, Math.min(this.file.size - this.pos, Math.max(65536, length))),
      );
    }
    const start = this.pos - this.base;
    this.pos += length;
    return this.buffer.subarray(start, start + length);
  }
  async entry() {
    const raw = decoder.decode(await this.next(HEADER));
    const [code, length, low, n] = raw.split(" ");
    if (
      checksum(encoder.encode(raw.slice(0, 67))) !== raw.slice(76, 84) ||
      !length ||
      !low ||
      !n ||
      !/^\d{16}$/.test(length) ||
      +length > MAX ||
      +n > 128 ||
      !Number.isSafeInteger(+low)
    )
      throw Error("Bad directory");
    const skip = () => {
      this.pos += Number(length) + 1;
    };
    const read = async () => {
      const bytes = await this.next(Number(length));
      if ((await this.next(1))[0] !== 10 || checksum(bytes) !== raw.slice(68, 76))
        throw Error("Bad checksum");
      return JSON.parse(decoder.decode(bytes)) as unknown;
    };
    return { kind: code?.at(-1), low: +low, count: +n, skip, read };
  }
}
async function identify(file: TraceSource, signal: AbortSignal) {
  const reader = new Reader(file, signal);
  const entry = await reader.entry();
  if (entry.kind !== "H") throw Error("Missing header");
  const info = header.parse(await entry.read());
  return { reader, info };
}
type Part = Awaited<ReturnType<typeof identify>>;
async function loadPart(
  { reader, info }: Part,
  out: Archive,
  offset: { skip: number; left: number; gap: boolean; budget: number },
) {
  let blocks = 0,
    count = 0;
  while (reader.pos < reader.file.size) {
    const e = await reader.entry();
    if (e.kind === "I") {
      const index = z.object({ blocks: serial, count: serial, fileId: id }).parse(await e.read());
      if (
        index.blocks !== blocks ||
        index.count !== count ||
        index.fileId !== info.fileId ||
        reader.pos !== reader.file.size
      )
        throw Error("Index mismatch");
      return;
    }
    if (e.kind === "C") {
      const config = header.parse(await e.read());
      if (config.taskId !== info.taskId || config.fileId !== info.fileId) throw Error("Wrong task");
      out.profile = config.profile;
      out.a = config.a;
      out.b = config.b;
      out.range = config.range;
      continue;
    }
    if (e.kind !== "D" || !e.count) throw Error("Bad block");
    blocks++;
    count += e.count;
    if (offset.skip >= e.count) {
      offset.skip -= e.count;
      e.skip();
      continue;
    }
    if (!offset.left) {
      out.more = true;
      return;
    }
    try {
      const block = data.parse(await e.read());
      const ids = new Map(out.profile.channels.map((c) => [c.id, c.quantity]));
      if (block.rows.some((r) => r[5].some(([id, v]) => !ids.has(id) || v.words.length > (ids.get(id) ?? 0))))
        throw Error("Invalid channel");
      if (block.rows.length !== e.count || block.rows[0]?.[0] !== e.low) throw Error("Bad count");
      for (const [no, timestamp, elapsed, duration, gap, entries] of block.rows) {
        if (offset.skip) {
          offset.skip--;
          continue;
        }
        if (!offset.left) {
          out.more = true;
          return;
        }
        offset.budget -=
          448 +
          entries.reduce(
            (bytes, [, cell]) =>
              bytes +
              400 +
              16 * cell.words.length +
              2 * cell.requestId.length +
              2 * (cell.error?.length ?? 0),
            0,
          );
        if (offset.budget < 0) throw RangeError("Memory limit");
        const prev = out.rows.at(-1);
        if (prev && (no <= prev.no || elapsed < prev.elapsed)) throw Error("Overlapping samples");
        if (prev && prev.no + 1 !== no) out.incomplete = offset.gap = true;
        out.rows.push({ no, timestamp, elapsed, duration, gap: gap || offset.gap, cells: new Map(entries) });
        offset.gap = false;
        offset.left--;
      }
      out.events.push(...block.events);
      if (out.events.length > 10000) out.events.splice(0, out.events.length - 10000);
    } catch (error) {
      if (error instanceof RangeError) throw error;
      out.incomplete = offset.gap = true;
    }
  }
  throw Error("No footer");
}
export async function openTrace(
  files: readonly TraceSource[],
  signal: AbortSignal,
  start = 0,
  limit = 10000,
  budget = 512 * 1048576,
) {
  const viewFile = files.find((f) => /\.mview$/i.test(f.name));
  const view = viewFile ? await readView(viewFile) : null;
  if (view && start === 0) {
    start = view.start;
    limit = view.length;
  }
  const parts: Part[] = [];
  let incomplete = false;
  for (const f of files.filter((f) => /\.mtrace$/i.test(f.name))) {
    try {
      const part = await identify(f, signal);
      if (parts.some((p) => p.info.taskId === part.info.taskId && p.info.fileId === part.info.fileId))
        continue;
      if (
        !view ||
        view.refs.some(
          (r) =>
            r.taskId === part.info.taskId && r.fileId === part.info.fileId && r.segment === part.info.segment,
        )
      )
        parts.push(part);
    } catch {
      signal.throwIfAborted();
      incomplete = true;
    }
  }
  parts.sort((a, b) => a.info.segment - b.info.segment);
  const first = parts[0]?.info;
  if (
    !first ||
    parts.some((p) => p.info.taskId !== first.taskId) ||
    new Set(parts.map((p) => p.info.segment)).size !== parts.length
  )
    throw Error("Source mismatch");
  const out: Archive = {
    ...first,
    incomplete: incomplete || (!!view && parts.length !== view.refs.length),
    files,
    rows: [],
    events: [],
    refs: [],
    start,
    more: false,
  };
  const offset = { budget, skip: start, left: limit, gap: false };
  let previous = 0;
  const union = new Map<string, TraceProfile["channels"][number]>();
  for (const part of parts) {
    const { fileId, taskId, segment } = part.info;
    out.refs.push({ name: part.reader.file.name, fileId, taskId, segment });
    if (segment !== previous + 1) out.incomplete = offset.gap = true;
    previous = segment;
    if (out.more) continue;
    out.profile = part.info.profile;
    for (const c of out.profile.channels) union.set(c.id, c);
    try {
      await loadPart(part, out, offset);
    } catch (error) {
      if (error instanceof RangeError) throw error;
      signal.throwIfAborted();
      out.incomplete = offset.gap = true;
    }
    for (const c of out.profile.channels) union.set(c.id, c);
  }
  if (!out.rows.length || union.size > 32) throw Error("Invalid range");
  out.profile = { ...out.profile, channels: [...union.values()] };
  if (view && view.profile.channels.some((c) => !union.has(c.id)) && !out.incomplete)
    throw Error("Wrong source");
  if (view)
    Object.assign(out, { profile: view.profile, range: view.range, a: view.a, b: view.b, clock: view.clock });
  return out;
}
