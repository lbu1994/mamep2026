import type { RegisterRow, RegisterSheet, TraceChannelProfile } from "@mamep2026/domain";
import { declaresScalarType, newRowId } from "@mamep2026/domain";
import { orderWords, type DataTypeResolver } from "@mamep2026/data-conversion";
import type { TraceCell } from "@mamep2026/application";
import { traceNumericValue } from "../trace-statistics";
export { available, matches } from "../trace-availability";

export type Channel = TraceChannelProfile;
function channelFor(sheet: RegisterSheet, row: RegisterRow, index: number): Channel {
  const decimal = row.dataType.match(/^(?:unsigned|signed)-(0\.0*1)$/)?.[1];
  return {
    id: row.rowId,
    rowId: row.rowId,
    name: row.name || "R" + row.addressDraft,
    type: row.dataType,
    address: row.addressValue?.value ?? 0,
    quantity: row.registerCount,
    scalar: declaresScalarType(sheet.addressLayout, row.dataType),
    order: {
      byteOrder: row.definition?.byteOrder,
      wordOrder: row.definition?.wordOrder,
    },
    unit: row.definition?.unit ?? "",
    color: index,
    enabled: true,
    visible: true,
    group: 1,
    scale: decimal ? Number(decimal) : 1,
    offset: 0,
    digits: decimal ? decimal.length - 2 : -1,
  };
}
export function decode(channel: Channel, words: number[], resolver: DataTypeResolver) {
  const { type, scalar, address } = channel;
  const rawValues = orderWords(words, type, channel.order);
  const rawValue = rawValues.reduce((value, word) => value * 65536 + word, 0);
  if (!scalar && (type.startsWith("signed") || type.startsWith("unsigned") || type === "unix-timestamp")) {
    const signed = type.startsWith("signed") && (rawValues[0] ?? 0) >= 32768;
    const value = signed ? rawValue - 2 ** (16 * words.length) : rawValue;
    return Number.isSafeInteger(value) ? value : null;
  }
  const result = traceNumericValue({ scalar, no: 0, rawValues, rawValue, dataType: type, address }, resolver);
  return result !== null && Number.isFinite(result) ? result : null;
}
export function valueOfCell(c: Channel, cell: TraceCell | undefined) {
  if (cell?.numeric == null) return null;
  const n = cell.numeric * c.scale + c.offset;
  return Number.isFinite(n) ? n : null;
}
export function exactValue(c: Channel, cell: TraceCell | undefined) {
  if (
    c.type === "unix-timestamp" &&
    !c.scalar &&
    c.scale === 1 &&
    c.offset === 0 &&
    cell?.words.length === c.quantity
  ) {
    return orderWords(cell.words, c.type, c.order)
      .reduce((n, w) => n * 65536n + BigInt(w), 0n)
      .toString();
  }
  return valueOfCell(c, cell);
}
export function display(c: Channel, cell: TraceCell | undefined) {
  const n = exactValue(c, cell);
  if (typeof n === "string") return n;
  return n === null ? "--" : c.digits < 0 ? String(Number(n.toPrecision(12))) : n.toFixed(c.digits);
}
export function raw(cell: TraceCell | undefined) {
  return cell?.words.map((w) => "0x" + w.toString(16).toUpperCase().padStart(4, "0")).join(" ") || "--";
}
export function time(ms: number) {
  const date = new Date(ms);
  return date.toTimeString().slice(0, 8) + "." + String(date.getMilliseconds()).padStart(3, "0");
}
export function color(c: Channel) {
  return "var(--signal-" + (c.color % 8) + ")";
}

export function sameTriggerSources(previous: Channel[], channels: Channel[]) {
  return (
    previous.length === channels.length &&
    channels.every((ch, i) => {
      const prev = previous[i];
      return (
        prev?.id === ch.id &&
        prev.scale === ch.scale &&
        prev.offset === ch.offset &&
        prev.enabled === ch.enabled
      );
    })
  );
}

export function appendChannels(
  sheet: RegisterSheet,
  existing: Channel[],
  rows: RegisterRow[],
  nextColor: number,
) {
  const channels = [...existing];
  for (const row of rows) {
    const channel = channelFor(sheet, row, nextColor++);
    if (channels.some((c) => c.id === channel.id)) channel.id = "source-" + newRowId();
    channels.push(channel);
  }
  return channels;
}
