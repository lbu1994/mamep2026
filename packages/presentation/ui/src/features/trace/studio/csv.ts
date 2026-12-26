import type { TraceFrame } from "@mamep2026/application";
import type { TraceProfile } from "@mamep2026/domain";
import type { FileHost } from "../../../host/host-contracts";
import { exactValue, raw, type Channel } from "./channels";
import type { EventNote } from "./journal";
import { metrics, statistics } from "./measurement";

export interface ExportSource {
  taskId: string;
  sheetId: string;
  profile: TraceProfile;
  rows: readonly TraceFrame[];
  events: readonly EventNote[];
  channels: Channel[];
  format: TraceProfile["format"];
  stats: boolean;
  clock?: "wall" | "relative" | "no";
}
export interface Member {
  suggestedName: string;
  content: string;
  mimeType: string;
}
const bom = "\ufeff";
export function escapeText(text: string) {
  return /^[\s]*[=@+-]|^[\t\r\n]/.test(text) ? "'" + text : text;
}
function csv(values: (number | string | null)[]) {
  return (
    values
      .map((value) => {
        if (value === null || (typeof value === "number" && !Number.isFinite(value))) return "";
        if (typeof value === "number") return String(value);
        const s = escapeText(value);
        return /["\n\r,]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
      })
      .join(",") + "\r\n"
  );
}
function stamp(n: number) {
  return new Date(n).toISOString().replace("T", " ").slice(0, -1);
}
function headers(channels: Channel[], format: TraceProfile["format"]) {
  const used = new Set(["No", "Timestamp", "Elapsed_ms"]);
  return channels.map((c) => {
    const columns: string[] = [];
    for (const suffix of [
      ...(format !== "value" ? ["_Raw"] : []),
      ...(format !== "raw" ? [c.unit ? "(" + c.unit + ")" : ""] : []),
    ]) {
      const base = c.name + suffix;
      let label = base;
      let n = 1;
      while (used.has(escapeText(label))) label = base + "_" + ++n;
      used.add(escapeText(label));
      columns.push(escapeText(label));
    }
    return { ...c, columns };
  });
}
export function csvGroup(source: ExportSource, base: string, failures = new Set<string>()) {
  const { rows, channels, format, profile, sheetId, taskId } = source;
  const first = rows[0],
    last = rows.at(-1);
  if (!first || !last || !channels.length) throw Error("Empty range");
  const mapping = headers(channels, format);
  const data = [bom, csv(["No", "Timestamp", "Elapsed_ms", ...mapping.flatMap((m) => m.columns)])];
  const events = source.events.filter(
    (e) => e.no >= first.no && e.no <= last.no && (!e.channel || channels.some((c) => c.id === e.channel)),
  );

  let size = 0;
  for (const row of rows) {
    const values: (number | string | null)[] = [
      row.no,
      source.clock && source.clock !== "wall" ? "" : stamp(row.timestamp),
      source.clock === "no" ? "" : Number(row.elapsed.toFixed(3)),
    ];
    for (const c of channels) {
      const cell = row.cells.get(c.id);
      if (format !== "value") values.push(cell?.words.length ? raw(cell) : "");
      if (format !== "raw") values.push(exactValue(c, cell));
      if (cell?.error || (cell && failures.has(c.id))) {
        events.push({
          no: row.no,
          timestamp: row.timestamp,
          channel: c.id,
          event: cell.error ? "failure" : "recovered",
          reason: cell.error ?? "",
        });
        if (cell.error) failures.add(c.id);
        else failures.delete(c.id);
      }
    }
    const line = csv(values);
    size += line.length;
    if (size > 32 * 1024 * 1024 || events.length > 200000) throw RangeError("Export too large");
    data.push(line);
  }
  const notes = [bom, csv(["Event", "Timestamp", "No", "Channel", "EventType", "Reason"])];
  events
    .sort((a, b) => a.no - b.no || a.timestamp - b.timestamp)
    .forEach((e, i) => notes.push(csv([i + 1, stamp(e.timestamp), e.no, e.channel, e.event, e.reason])));
  const meta = {
    version: 1,
    taskId,
    sheetId,
    windowId: profile.id,
    name: profile.name,
    fileId: base,
    segment: 1,
    timeZone: "UTC",
    timestampSource: "round-start",
    clock: source.clock ?? "wall",
    start: source.clock && source.clock !== "wall" ? null : stamp(first.timestamp),
    first: first.no,
    last: last.no,
    format,
    config: profile.config,
    channels: mapping,
  };
  const member = (ext: string, content: string): Member => ({
    suggestedName: base + ext,
    content,
    mimeType: ext === ".json" ? "application/json" : "text/csv;charset=utf-8",
  });
  const group = [
    member(".csv", data.join("")),
    member(".json", JSON.stringify(meta, null, 2)),
    member(".events.csv", notes.join("")),
  ];
  if (source.stats) {
    const summary = channels.map((c) => {
      const result = statistics(rows, c);
      return csv([c.id, c.name, c.unit, first.no, last.no, ...metrics.map((key) => result[key])]);
    });
    group.push(
      member(
        ".statistics.csv",
        bom +
          csv([
            "Channel",
            "Name",
            "Unit",
            "First",
            "Last",
            "Min",
            "Max",
            "Mean",
            "PeakToPeak",
            "RMS",
            "StdDevP",
            "Valid",
            "Missing",
          ]) +
          summary.join(""),
      ),
    );
  }
  return group;
}
export async function saveGroup(
  host: Pick<FileHost, "saveTextFile">,
  files: Member[],
  download: boolean,
  signal: AbortSignal,
) {
  let completed = 0;
  const paths = new Set<string>();
  for (const file of files) {
    if (signal.aborted) return { state: "cancel" as const, completed };
    try {
      const result = await host.saveTextFile(file);
      if (!result.ok) return { state: "failed" as const, completed };
      if (!result.value.saved || signal.aborted) return { state: "cancel" as const, completed };
      const path = result.value.filePath;
      if (path && paths.has(path)) return { state: "failed" as const, completed };
      if (path) paths.add(path);
      completed++;
    } catch {
      return { state: "failed" as const, completed };
    }
  }
  return { state: download ? ("downloaded" as const) : ("saved" as const), completed };
}
