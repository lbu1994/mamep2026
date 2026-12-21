import {
  createEmptyRow,
  DEFAULT_ADDRESS_LAYOUT,
  MAX_WORKSPACE_EXPANDED_ROWS,
  RegisterAddress,
  registerRangeFits,
  validateRowExpansion,
  type RegisterSheet,
  type RegisterRow,
  type RegisterRadix,
} from "@mamep2026/domain";
import {
  formatRegisterAddressRange,
  parseRegisterAddressDraft,
  createDataTypeResolver,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";
import { commitCellText } from "../validation/cell-text";
import { rowDataTypeError } from "../validation/type-validation";
import { resizeRegisters } from "../rows/child-register";
import {
  matchColumns,
  RegisterCsvError,
  type RegisterCsvImportPreview,
  type ParsedRegisterCsv,
  type RegisterCsvIssue,
  type Field,
} from "./format";
import { restoreChildren } from "./children";

function settingsOf(
  file: ParsedRegisterCsv,
  issues: RegisterCsvIssue[],
): RegisterCsvImportPreview["settings"] {
  const values = file.metadata;
  const settings: RegisterCsvImportPreview["settings"] = {};
  const warn = (field: string) =>
    issues.push({
      record: [...values.keys()].indexOf(field) + 1,
      field,
      code: "config",
    });
  const name = values.get("tablename")?.trim();
  if (name) settings.name = name;
  const slave = values.get("slaveaddress");
  if (slave !== undefined) {
    if (/^\d+$/.test(slave) && Number(slave) <= 255)
      settings.slaveAddress = Number(slave);
    else warn("slaveaddress");
  }
  const radix = values.get("addressradix");
  if (radix === "dec" || radix === "hex") settings.registerRadix = radix;
  else if (radix !== undefined) warn("addressradix");
  const mode = values.get("writeverify");
  const delayMs = Number(values.get("writeverifydelayms"));
  if (mode === "off" || mode === "immediate")
    settings.writeVerify = { mode, delayMs: null };
  else if (mode === "delayed" && [100, 200, 500].includes(delayMs))
    settings.writeVerify = { mode, delayMs };
  else if (mode !== undefined) warn("writeverify");
  return settings;
}

export interface CsvRecord {
  record: number;
  get: (key: Field) => string;
}
export interface ImportContext {
  sheet: RegisterSheet;
  radix: RegisterRadix;
  resolver: DataTypeResolver;
  issues: RegisterCsvIssue[];
  expanded: number;
}

function readParent(context: ImportContext, source: CsvRecord): RegisterRow {
  const { sheet, radix, resolver, issues } = context;
  const { record, get } = source;
  const layout = sheet.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
  const row = createEmptyRow(
    sheet.type,
    layout,
    (type) => resolver.unitCount(type) ?? 1,
  );
  row.name = get("name");
  row.comment = get("comment");
  const raw = get("address");
  const addressText =
    layout.scalarTypes && radix === "dec" && /^\d+$/.test(raw)
      ? Number(raw)
          .toString(16)
          .padStart(layout.bits / 4, "0")
      : raw;
  const parsed =
    layout.scalarTypes && radix === "dec" && raw !== "" && !/^\d+$/.test(raw)
      ? null
      : parseRegisterAddressDraft(addressText, radix, layout);
  const address = parsed?.ok ? parsed.value : null;
  if (!layout.scalarTypes && address) row.registerCount = address.count;
  const type = get("type").trim();
  if (type) {
    const count = layout.scalarTypes
      ? (resolver.unitCount(type) ?? 1)
      : row.registerCount;
    if (
      rowDataTypeError(
        sheet.type,
        { dataType: type, registerCount: count },
        resolver,
        layout,
      )
    )
      issues.push({ record, field: "Type", code: "default" });
    else {
      row.dataType = type;
      row.registerCount = count;
    }
  }
  if (rowDataTypeError(sheet.type, row, resolver, layout)) {
    if (layout.scalarTypes) throw new RegisterCsvError("format", record);
    row.registerCount = 1;
  }
  if (
    address &&
    (layout.scalarTypes || row.registerCount === address.count) &&
    registerRangeFits(address.value, row.registerCount, layout)
  ) {
    const start = RegisterAddress.create(address.value, layout);
    if (start.ok) {
      row.addressValue = start.value;
      row.addressDraft = formatRegisterAddressRange(
        address.value,
        row.registerCount,
        sheet.registerRadix,
        layout,
      );
    }
  }
  if (raw && !row.addressValue)
    issues.push({ record, field: "Address", code: "address" });
  context.expanded += 1 + (row.registerCount > 1 ? row.registerCount : 0);
  if (context.expanded > MAX_WORKSPACE_EXPANDED_ROWS)
    throw new RegisterCsvError("limit", record);
  if (!layout.scalarTypes)
    row.registers = resizeRegisters(row, row.registerCount);
  const data = get("data");
  if (data !== "") {
    const committed = commitCellText(row, data, resolver, layout);
    if (committed.ok) return committed.value;
    issues.push({ record, field: "Data", code: "data" });
  }
  return row;
}

export function* prepareRows(
  file: ParsedRegisterCsv,
  sheet: RegisterSheet,
  resolver: DataTypeResolver = createDataTypeResolver(),
  hidden: readonly string[] = [],
): Generator<void, RegisterCsvImportPreview> {
  const issues: RegisterCsvIssue[] = [];
  const settings = settingsOf(file, issues);
  const { matched, get, address } = matchColumns(file, hidden, issues);
  const radix =
    address === "address(dec)"
      ? "dec"
      : address === "address(hex)"
        ? "hex"
        : sheet.registerRadix;
  const context: ImportContext = {
    sheet,
    radix,
    resolver,
    issues,
    expanded: 0,
  };
  const rows: RegisterRow[] = [];
  const groups = new Map<string, RegisterRow | null>();
  const children: CsvRecord[] = [];
  for (const [index, cells] of file.records.entries()) {
    if (index > 0 && index % 512 === 0) yield;
    const record = file.firstRecord + index;
    if (cells.length > file.headers.length)
      throw new RegisterCsvError("format", record);
    const source: CsvRecord = { record, get: (key) => get(cells, key) };
    const kind =
      file.mode === "simple" || cells.every((cell) => cell === "")
        ? "register"
        : source.get("rowtype").trim().toLowerCase();
    if (kind === "word" || kind === "bit") {
      children.push(source);
      continue;
    }
    if (kind !== "register") {
      issues.push({ record, field: "RowType", code: "child" });
      continue;
    }
    const row = readParent(context, source);
    row.order = rows.length + 1;
    rows.push(row);
    const id = source.get("groupid").trim();
    if (file.mode === "full") {
      if (!id || groups.has(id))
        issues.push({ record, field: "GroupID", code: "group" });
      if (id) groups.set(id, groups.has(id) ? null : row);
    }
  }
  if (!rows.length) throw new RegisterCsvError("empty");
  yield* restoreChildren(context, groups, children);
  if (!validateRowExpansion(rows).ok) throw new RegisterCsvError("limit");
  return { rows, issues, matched, settings };
}
