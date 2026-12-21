import {
  MAX_WORKSPACE_EXPANDED_ROWS,
  type RegisterRow,
  type RegisterSheet,
} from "@mamep2026/domain";

export const CSV_BYTE_LIMIT = 16 * 1024 * 1024;
export const FORMAT = "Mamep Register Table";
export const VERSION = "1";
export type RegisterCsvMode = "simple" | "full";
type IssueCode =
  | "ignored"
  | "address"
  | "data"
  | "default"
  | "child"
  | "conflict"
  | "group"
  | "config";
export interface RegisterCsvIssue {
  record: number;
  field: string;
  code: IssueCode;
}
export interface RegisterCsvImportPreview {
  rows: RegisterRow[];
  settings: Partial<
    Pick<
      RegisterSheet,
      "name" | "slaveAddress" | "registerRadix" | "writeVerify"
    >
  >;
  issues: RegisterCsvIssue[];
  matched: number;
}
export interface ParsedRegisterCsv {
  mode: RegisterCsvMode;
  metadata: Map<string, string>;
  headers: string[];
  records: string[][];
  firstRecord: number;
}

export class RegisterCsvError extends Error {
  readonly code:
    | "format"
    | "size"
    | "limit"
    | "version"
    | "columns"
    | "duplicate"
    | "empty"
    | "encoding";
  readonly record: number;
  constructor(code: RegisterCsvError["code"], record = 0) {
    super(code);
    this.code = code;
    this.record = record;
  }
}

// Slice whole fields instead of building one string per character. Bound the
// number of cells as well as file bytes before allocating an array per row.
function* recordsOf(text: string): Generator<void, string[][]> {
  const records: string[][] = [];
  let row: string[] = [];
  let start = 0;
  let quoted = false;
  let closed = false;
  let cells = 0;
  for (let offset = 0; offset <= text.length; offset++) {
    if (offset > 0 && offset % 65536 === 0) yield;
    const ch = text[offset];
    if (quoted) {
      if (ch === undefined)
        throw new RegisterCsvError("format", records.length + 1);
      if (ch === '"') {
        if (text[offset + 1] === '"') offset++;
        else {
          quoted = false;
          closed = true;
        }
      }
      continue;
    }
    if (ch === '"' && offset === start) {
      quoted = true;
      continue;
    }
    if (ch !== "," && ch !== "\n" && ch !== "\r" && ch !== undefined) {
      if (closed || ch === '"')
        throw new RegisterCsvError("format", records.length + 1);
      continue;
    }
    if (ch === undefined && start === offset && row.length === 0) break;
    if (++cells > MAX_WORKSPACE_EXPANDED_ROWS * 16)
      throw new RegisterCsvError("limit");
    row.push(
      closed
        ? text.slice(start + 1, offset - 1).replaceAll('""', '"')
        : text.slice(start, offset),
    );
    closed = false;
    if (ch !== ",") {
      records.push(row);
      if (records.length > MAX_WORKSPACE_EXPANDED_ROWS + 32)
        throw new RegisterCsvError("limit");
      row = [];
      if (ch === "\r" && text[offset + 1] === "\n") offset++;
    }
    start = offset + 1;
  }
  return records;
}

/** Count encoded bytes without allocating a second copy of the input. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.codePointAt(index) ?? 0;
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else {
      bytes += 4;
      index++;
    }
  }
  return bytes;
}

export function* parseRecords(
  source: string,
): Generator<void, ParsedRegisterCsv> {
  if (source.length > CSV_BYTE_LIMIT || utf8ByteLength(source) > CSV_BYTE_LIMIT)
    throw new RegisterCsvError("size");
  if (source.includes("\0")) throw new RegisterCsvError("format");
  const records = yield* recordsOf(source.replace(/^\uFEFF/, ""));
  const metadata = new Map<string, string>();
  const mode =
    records[0]?.[0]?.trim().toLowerCase() === "#format" ? "full" : "simple";
  let index = 0;
  if (mode === "full") {
    while (records[index]?.[0]?.trim().startsWith("#")) {
      const row = records[index++] ?? [];
      const key = row[0]?.trim().slice(1).trim().toLowerCase() ?? "";
      if (metadata.has(key) || row.length !== 2)
        throw new RegisterCsvError("format", index);
      metadata.set(key, row[1] ?? "");
    }
    if (metadata.get("format") !== FORMAT)
      throw new RegisterCsvError("format", 1);
    if (metadata.get("version") !== VERSION)
      throw new RegisterCsvError("version");
    if (records[index]?.length === 1 && records[index]?.[0] === "") index++;
  }
  const headers = records[index] ?? [];
  if (headers.length === 0) throw new RegisterCsvError("columns");
  return {
    mode,
    metadata,
    headers,
    records: records.slice(index + 1),
    firstRecord: index + 2,
  };
}

export const fields = ["name", "address", "data", "type", "comment"] as const;
export type Field = (typeof fields)[number] | "groupid" | "rowtype" | "bit";
export function matchColumns(
  file: ParsedRegisterCsv,
  hidden: readonly string[],
  issues: RegisterCsvIssue[],
) {
  const columns = new Map<string, number>();
  const headers = file.headers.map((h) => h.trim().toLowerCase());
  const address = ["address(dec)", "address(hex)", "address"].find((key) =>
    headers.includes(key),
  );
  const keys = new Set<string>(fields.filter((key) => !hidden.includes(key)));
  if (file.mode === "full")
    for (const key of ["groupid", "rowtype", "bit"]) keys.add(key);
  headers.forEach((header, index) => {
    const key = header === address ? "address" : header;
    if (!keys.has(key) || (key === "address" && header !== address)) {
      issues.push({
        record: file.firstRecord - 1,
        field: file.headers[index] ?? "",
        code: "ignored",
      });
    } else {
      if (columns.has(key))
        throw new RegisterCsvError("duplicate", file.firstRecord - 1);
      columns.set(key, index);
    }
  });
  const matched = fields.filter((key) => columns.has(key)).length;
  if (!matched) throw new RegisterCsvError("columns");
  if (file.mode === "full" && !columns.has("rowtype"))
    throw new RegisterCsvError("format");
  const get = (row: string[], key: Field) => row[columns.get(key) ?? -1] ?? "";
  return { matched, get, address };
}
