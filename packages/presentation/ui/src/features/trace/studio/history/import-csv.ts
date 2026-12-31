import { z } from "zod";
import { traceProfiles } from "@mamep2026/workspace";
import type { TraceSource } from "@mamep2026/platform-api";
import type { TraceCell, TraceFrame } from "@mamep2026/application";
import type { TraceProfile } from "@mamep2026/domain";
import { decode, type Channel } from "../channels";
import type { Archive } from "./archive";

const member = z.object({
  version: z.literal(1),
  taskId: z.string().min(1).max(512),
  fileId: z.string().min(1).max(512),
  segment: z.number().int().positive(),
  format: z.enum(["value", "raw", "both"]),
  clock: z.enum(["wall", "relative", "no"]).optional(),
  channels: z.array(z.object({ columns: z.array(z.string()).max(2) }).passthrough()).max(32),
});
type Meta = z.infer<typeof member>;
export type Mapping = {
  separator: string;
  time: number;
  period: number;
  sort: boolean;
  selected: number[];
  unit: string;
  hex: boolean;
  seconds: boolean;
};
export const initial: Mapping = {
  separator: ",",
  time: -1,
  period: 100,
  sort: false,
  selected: [],
  unit: "",
  hex: false,
  seconds: false,
};
function timestamp(s: string, seconds = false) {
  if (!s.trim()) return NaN;
  const value = Number(s);
  if (Number.isFinite(value)) return value * (seconds ? 1000 : 1);
  return /^\d{4}-\d\d-\d\d/.test(s)
    ? Date.parse(s.replace(" ", "T") + (/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? "" : "Z"))
    : NaN;
}
async function* records(file: TraceSource, sep: string, signal: AbortSignal) {
  let value = "",
    fields: string[] = [],
    quoted = false,
    closing = false;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let pos = 0; pos < file.size;) {
    signal.throwIfAborted();
    const chunk = await file.read(pos, Math.min(262144, file.size - pos));
    pos += chunk.length;
    for (const ch of decoder.decode(chunk, { stream: pos < file.size })) {
      if (quoted) {
        if (closing) {
          if (ch === '"') {
            closing = false;
            value += ch;
            continue;
          }
          closing = quoted = false;
        } else {
          if (ch === '"') closing = true;
          else value += ch;
          continue;
        }
      }
      if (ch === '"' && !value) quoted = true;
      else if (ch === sep || ch === "\n") {
        fields.push(value);
        value = "";
        if (fields.length > 4096) throw RangeError();
        if (ch === "\n") {
          yield fields;
          fields = [];
        }
      } else if (ch !== "\r") value += ch;
    }
    if (value.length > 1048576 || fields.reduce((n, f) => n + f.length, 0) > 4194304) throw RangeError();
  }
  if (quoted && !closing) throw Error("Unclosed quotation");
  if (value || fields.length) yield [...fields, value];
}
export async function inspectCsv(files: readonly TraceSource[], sep: string, signal: AbortSignal) {
  const groups: {
    file: TraceSource;
    headers: string[];
    meta: Meta | undefined;
    preview: string[][];
    notes: TraceSource | undefined;
  }[] = [];
  for (const file of files.filter(
    (f) => /\.csv$/i.test(f.name) && !/\.(events|statistics)\.csv$/i.test(f.name),
  )) {
    const base = file.name.slice(0, -4);
    const json = files.find((f) => f.name === base + ".json");
    let meta: Meta | undefined;
    if (json) {
      if (json.size > 4194304) throw RangeError();
      meta = member.parse(JSON.parse(new TextDecoder().decode(await json.read(0, json.size))));
    }
    const preview: string[][] = [];
    for await (const row of records(file, meta ? "," : sep, signal)) {
      preview.push(row);
      if (preview.length === 5) break;
    }
    const headers = preview.shift();
    if (
      !headers ||
      !preview.length ||
      (meta &&
        JSON.stringify(headers) !==
          JSON.stringify(["No", "Timestamp", "Elapsed_ms", ...meta.channels.flatMap((c) => c.columns)]))
    )
      throw Error("Column mismatch");
    groups.push({ file, headers, meta, preview, notes: files.find((f) => f.name === base + ".events.csv") });
  }
  if (
    !groups.length ||
    (groups.length > 1 && groups.some((g) => !g.meta || g.meta.taskId !== groups[0]?.meta?.taskId))
  )
    throw Error("Task mismatch");
  return groups.sort((a, b) => (a.meta?.segment ?? 0) - (b.meta?.segment ?? 0));
}
type Groups = Awaited<ReturnType<typeof inspectCsv>>;
function mapped(meta: Meta | undefined, headers: string[], map: Mapping, profile: TraceProfile) {
  if (meta) {
    const channels = meta.channels.map(({ columns: _, ...c }) => c);
    const checked = traceProfiles.parse([{ ...profile, channels, plots: undefined, scales: [] }])[0];
    if (!checked) throw Error();
    return checked.channels;
  }
  return map.selected
    .filter((i) => i !== map.time)
    .map((i): Channel => ({
      id: "column-" + i,
      rowId: "column-" + i,
      address: i,
      quantity: 1,
      name: headers[i]?.slice(0, 200) || "Column " + (i + 1),
      type: map.hex ? "hex" : "decimal",
      unit: map.unit,
      scalar: true,
      color: i,
      group: 1,
      scale: 1,
      offset: 0,
      digits: -1,
      visible: true,
      enabled: true,
    }));
}
function convert(c: Channel, raw: string, value: string, resolver: Parameters<typeof decode>[2]): TraceCell {
  const words = /^0x[\da-f]{4}( 0x[\da-f]{4}){0,124}$/i.test(raw) ? raw.split(" ").map(Number) : [];
  const numeric =
    words.length && words.length === c.quantity
      ? decode(c, words, resolver)
      : value.trim() && c.scale
        ? (Number(value) - c.offset) / c.scale
        : NaN;
  return {
    words,
    numeric: Number.isFinite(numeric) ? numeric : null,
    requestId: "csv",
    error: Number.isFinite(numeric) ? undefined : "INVALID_VALUE",
  };
}
export async function importCsv(
  files: readonly TraceSource[],
  groups: Groups,
  map: Mapping,
  profile: TraceProfile,
  resolver: Parameters<typeof decode>[2],
  signal: AbortSignal,
  start: number,
  limit: number,
  budget = 512 * 1048576,
) {
  const rows: TraceFrame[] = [],
    channels = new Map<string, Channel>();
  const meta = groups[0]?.meta;
  const clock = meta
    ? (meta.clock ?? "wall")
    : map.time === -1
      ? "no"
      : map.time === -2
        ? "relative"
        : "wall";
  const out: Archive = {
    rows,
    mapping: map,
    profile,
    refs: [],
    events: [],
    clock,
    files,
    more: false,
    incomplete: false,
    start,
    a: null,
    b: null,
    range: null,
  };
  const report = { index: 0, invalid: 0, anomalies: 0, where: "", prevTime: -Infinity, budget };
  let previous = 0;
  for (const g of groups) {
    const list = mapped(g.meta, g.headers, map, profile);
    if (!list.length) throw Error("Empty selection");
    for (const c of list) channels.set(c.id, c);
    if (channels.size > 32) throw RangeError();
    if (g.meta) {
      if (previous + 1 !== g.meta.segment) out.incomplete = true;
      previous = g.meta.segment;
      out.refs.push({
        name: g.file.name,
        taskId: g.meta.taskId,
        fileId: g.meta.fileId,
        segment: g.meta.segment,
      });
    }
    await readRows(g, list, out, map, resolver, signal, limit, report);
    if (out.more) break;
  }
  const { anomalies, where, invalid } = report;
  if (anomalies && !map.sort) throw new Error("time:" + anomalies);
  if (!rows.length) throw Error("No rows");
  if (!meta && clock === "wall") {
    if (map.sort) rows.sort((a, b) => a.timestamp - b.timestamp);
    const origin = rows[0]?.timestamp ?? 0;
    rows.forEach((r, i) => {
      r.no = start + i + 1;
      r.elapsed = r.timestamp - origin;
    });
  }
  const breaks = new Set(out.events.filter((e) => e.event === "resume").map((e) => e.no));
  for (const row of rows) if (breaks.has(row.no)) row.gap = true;
  out.issues = [invalid ? invalid + " · " + where : "", anomalies ? "Δt × " + anomalies : ""]
    .filter(Boolean)
    .join(" / ");
  out.profile = {
    ...profile,
    name: groups[0]?.file.name.slice(0, 80) || "CSV",
    channels: [...channels.values()],
    mode: "split",
    format: "value",
    plots: undefined,
    heights: undefined,
    scales: [],
    columns: [],
    axis: clock === "no" ? "no" : "elapsed",
    analysis: null,
  };
  return out;
}

async function readRows(
  g: Groups[number],
  list: Channel[],
  out: Archive,
  map: Mapping,
  resolver: Parameters<typeof decode>[2],
  signal: AbortSignal,
  limit: number,
  report: {
    index: number;
    invalid: number;
    anomalies: number;
    where: string;
    prevTime: number;
    budget: number;
  },
) {
  const { clock, start, rows } = out;
  let line = 0;
  for await (const fields of records(g.file, g.meta ? "," : map.separator, signal)) {
    if (!line++) continue;
    if (report.index++ < start) continue;
    if (report.index - start > limit) {
      out.more = true;
      break;
    }
    report.budget -= 448 + list.reduce((sum, c) => sum + 416 + 16 * c.quantity, 0);
    if (report.budget < 0) throw RangeError();
    const no = g.meta ? Number(fields[0]) : report.index;
    const last = rows.at(-1);
    if (!Number.isSafeInteger(no) || no < 1 || (last && no <= last.no)) throw Error("Invalid sequence");
    const time =
      clock === "wall" ? timestamp(fields[g.meta ? 1 : map.time] ?? "", map.seconds && !g.meta) : 0;
    if (clock === "wall" && !g.meta) {
      if (!Number.isFinite(time) || Math.abs(time) > 8640000000000000 || time <= report.prevTime) {
        report.anomalies++;
        if (!map.sort || !Number.isFinite(time) || Math.abs(time) > 8640000000000000) continue;
      }
      report.prevTime = time;
    }
    const elapsed = g.meta ? Number(fields[2]) : clock === "relative" ? (report.index - 1) * map.period : 0;
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(elapsed) ||
      elapsed < 0 ||
      (last && last.elapsed > elapsed)
    )
      throw Error("Invalid time");
    const cells = new Map<string, TraceCell>();
    let col = 3;
    for (const c of list) {
      const pos = g.meta ? col : c.address;
      const raw = g.meta && g.meta.format !== "value" ? (fields[col++] ?? "") : "";
      const field = fields[g.meta ? col++ : pos] ?? "";
      if (g.meta?.format === "raw") col--;
      const converted =
        g.meta?.format === "raw"
          ? ""
          : map.hex && !g.meta
            ? /^(0x)?[\da-f]+$/i.test(field)
              ? String(parseInt(field, 16))
              : ""
            : field;
      const cell = convert(c, raw, converted, resolver);
      if (cell.error) {
        report.invalid++;
        report.where ||= line + " × " + (pos + 1);
      }
      cells.set(c.id, cell);
    }
    const gap = !!last && (no !== last.no + 1 || (!!g.meta && line === 2 && out.incomplete));
    if (gap) out.incomplete = true;
    rows.push({ no, timestamp: time, elapsed, duration: 0, gap, cells });
  }
  if (g.notes) {
    let header = true;
    for await (const [, stamp, no, channel, event, reason] of records(g.notes, ",", signal)) {
      if (header) {
        header = false;
        continue;
      }
      if (!no || !event || !stamp || !Number.isFinite(timestamp(stamp)) || !Number.isSafeInteger(+no))
        continue;
      if (out.events.length >= 10000) {
        out.incomplete = true;
        break;
      }
      out.events.push({
        timestamp: timestamp(stamp),
        no: +no,
        channel: channel ?? "",
        event,
        reason: reason ?? "",
      });
    }
  }
}
