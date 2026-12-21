import {
  DEFAULT_ADDRESS_LAYOUT,
  validateRowExpansion,
  type RegisterSheet,
  type RegisterRow,
} from "@mamep2026/domain";
import {
  formatRawValue,
  formatRegisterAddressRange,
} from "@mamep2026/data-conversion";
import { csvEscape } from "../operations/row-clipboard";
import { buildBitEntries } from "../rows/bit-register";
import { childDataType } from "../rows/child-register";
import {
  CSV_BYTE_LIMIT,
  utf8ByteLength,
  FORMAT,
  VERSION,
  RegisterCsvError,
  fields,
  type RegisterCsvMode,
} from "./format";

export function registerCsvFileName(name: string) {
  const clean = Array.from(name, (ch) =>
    ch.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(ch) ? "_" : ch,
  )
    .slice(0, 100)
    .join("")
    .trim()
    .replace(/[. ]+$/, "");
  return (
    (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? "_" : "") +
    (clean || "Registers") +
    ".csv"
  );
}

type Emit = (
  kind: string,
  bit: string,
  name: string,
  address: string,
  data: string,
  type: string,
  comment: string,
) => void;

function* emitRow(
  sheet: RegisterSheet,
  row: RegisterRow,
  full: boolean,
  emit: Emit,
) {
  const layout = sheet.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
  const radix = layout.scalarTypes ? "hex" : sheet.registerRadix;
  const start = row.addressValue?.value;
  const address = (index: number, count: number) =>
    start === undefined
      ? ""
      : formatRegisterAddressRange(
          start + index * layout.stride,
          count,
          radix,
          layout,
        );
  emit(
    "Register",
    "",
    row.name,
    address(0, row.registerCount),
    row.cellText,
    row.dataType,
    row.comment,
  );
  if (!full || layout.scalarTypes) return;
  for (let index = 0; index < row.registerCount; index++) {
    if (index > 0 && index % 512 === 0) yield;
    const type =
      row.registerCount === 1 ? row.dataType : childDataType(row, index);
    const wordAddress = address(index, 1);
    if (row.registerCount > 1) {
      const meta = row.registers?.[index];
      const raw = row.registerValues?.[index]?.value;
      emit(
        "Word",
        "",
        meta?.name ?? "",
        wordAddress,
        raw === undefined ? "" : formatRawValue(raw, type),
        type,
        meta?.comment ?? "",
      );
    }
    if (type === "binary") {
      for (const entry of buildBitEntries(row, index)) {
        emit(
          "Bit",
          String(entry.bit),
          entry.name,
          wordAddress,
          String(entry.value ?? ""),
          "bool",
          entry.comment,
        );
      }
    }
  }
}

export function* serializeRows(
  sheet: RegisterSheet,
  mode: RegisterCsvMode,
  hidden: readonly string[] = [],
): Generator<void, string> {
  if (!validateRowExpansion(sheet.rows).ok) throw new RegisterCsvError("limit");
  const lines: string[] = [];
  let bytes = utf8ByteLength("\uFEFF");
  function line(...values: string[]) {
    const record = values.map(csvEscape).join(",") + "\r\n";
    bytes += utf8ByteLength(record);
    if (bytes > CSV_BYTE_LIMIT) throw new RegisterCsvError("size");
    lines.push(record);
  }
  const full = mode === "full";
  const radix = sheet.addressLayout?.scalarTypes ? "hex" : sheet.registerRadix;
  if (full) {
    line("#Format", FORMAT);
    line("#Version", VERSION);
    line("#TableName", sheet.name);
    line("#TableType", sheet.type);
    line("#SlaveAddress", String(sheet.slaveAddress));
    line("#AddressRadix", radix);
    line("#WriteVerify", sheet.writeVerify.mode);
    if (sheet.writeVerify.mode === "delayed")
      line("#WriteVerifyDelayMs", String(sheet.writeVerify.delayMs));
    line();
  }
  const keep = (cells: string[]) =>
    cells.filter((_, index) => !hidden.includes(fields[index] ?? ""));
  const names = keep([
    "Name",
    "Address(" + radix.toUpperCase() + ")",
    "Data",
    "Type",
    "Comment",
  ]);
  if (!names.length) throw new RegisterCsvError("columns");
  const bitIndex = names.filter(
    (name) => name === "Name" || name.startsWith("Address"),
  ).length;
  function record(group: string, kind: string, bit: string, cells: string[]) {
    if (full) {
      cells.splice(bitIndex, 0, bit);
      cells.unshift(group, kind);
    }
    line(...cells);
  }
  record("GroupID", "RowType", "Bit", names);
  for (const [index, row] of sheet.rows.entries()) {
    if (index > 0 && index % 256 === 0) yield;
    yield* emitRow(sheet, row, full, (kind, bit, ...values) =>
      record(String(index + 1), kind, bit, keep(values)),
    );
  }
  return "\uFEFF" + lines.join("");
}
