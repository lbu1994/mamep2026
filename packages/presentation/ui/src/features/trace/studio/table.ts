import type { TraceFrame } from "@mamep2026/application";
import type { TFunction } from "i18next";
import type { View } from "./useView";
import { time, display, raw, exactValue, color, type Channel } from "./channels";
import { sample } from "./measurement";
import { escapeText } from "./csv";

export interface Column {
  id: string;
  title: string;
  ink?: string;
  read: (row: TraceFrame, full: boolean) => string;
  hint?: (row: TraceFrame) => string;
}
function valueColumn(c: Channel, isRaw: boolean): Column {
  return {
    id: c.id + (isRaw ? "-raw" : "-value"),
    title: c.name + (isRaw ? " · HEX" : c.unit ? " (" + c.unit + ")" : ""),
    ink: color(c),
    read: (row, full) => {
      const cell = row.cells.get(c.id);
      if (isRaw) return raw(cell);
      return full ? String(exactValue(c, cell) ?? "") : display(c, cell);
    },
    hint: (row) => {
      const cell = row.cells.get(c.id);
      return (
        cell?.error ??
        (cell
          ? raw(cell) + " · " + cell.numeric + " × " + c.scale + " + " + c.offset + " = " + display(c, cell)
          : "--")
      );
    },
  };
}
export function buildColumns(view: View, t: TFunction) {
  const { profile, axis } = view;
  const keys =
    view.clock === "no"
      ? ["no"]
      : [
          "no",
          ...new Set([
            axis === "timestamp" ? "timestamp" : "elapsed",
            ...profile.columns.filter((k) => view.clock === "wall" || k !== "timestamp"),
          ]),
        ];
  const result: Column[] = keys.map((key) => ({
    id: key,
    title:
      t("trace." + (key === "interval" ? "spacing" : key === "timestamp" ? "clock" : key)) +
      (["elapsed", "interval", "duration"].includes(key) ? " (ms)" : ""),
    read: (row, full) => {
      const prev = sample(view.rows, row.no - 1);
      if (key === "status")
        return (
          view.channels
            .map((c) => row.cells.get(c.id)?.error)
            .filter(Boolean)
            .join(" · ") || (row.gap ? "—" : "OK")
        );
      if (key === "timestamp") return time(row.timestamp);
      if (key === "no") return String(row.no);
      if (key === "interval" && (!prev || row.gap)) return "--";
      const n =
        key === "interval"
          ? row.elapsed - (prev?.elapsed ?? 0)
          : key === "elapsed"
            ? row.elapsed
            : row.duration;
      return String(full ? n : Number(n.toFixed(2)));
    },
  }));
  for (const c of view.channels) {
    if (profile.format !== "value") result.push(valueColumn(c, true));
    if (profile.format !== "raw") result.push(valueColumn(c, false));
  }
  return result;
}
export interface Cell {
  row: number;
  col: number;
}
export interface Selection {
  from: Cell;
  to: Cell;
}
export function contains(selection: Selection, cell: Cell) {
  const { from, to } = selection;
  return (
    cell.row >= Math.min(from.row, to.row) &&
    cell.row <= Math.max(from.row, to.row) &&
    cell.col >= Math.min(from.col, to.col) &&
    cell.col <= Math.max(from.col, to.col)
  );
}
export function copyRange(
  selection: Selection,
  rows: readonly TraceFrame[],
  columns: Column[],
  headers: boolean,
  full: boolean,
) {
  const { from, to } = selection;
  const selected = columns.slice(Math.min(from.col, to.col), Math.max(from.col, to.col) + 1);
  const lines = headers
    ? [selected.map((c) => escapeText(c.title.replace(/[\t\r\n]/g, " "))).join("\t")]
    : [];
  let length = 0;
  for (const row of rows) {
    if (row.no < Math.min(from.row, to.row) || row.no > Math.max(from.row, to.row)) continue;
    const line = selected
      .map((c) => {
        const value = c.read(row, full);
        return value === "--" ? "" : value;
      })
      .join("\t");
    length += line.length;
    if (length > 16000000) throw RangeError("Clipboard limit");
    lines.push(line);
  }
  return lines.join("\r\n");
}
