import {
  BITS_PER_REGISTER,
  DEFAULT_ADDRESS_LAYOUT,
  isBuiltinDataType,
  type RegisterRow,
} from "@mamep2026/domain";
import {
  parseRegisterAddressDraft,
  formatRawValue,
} from "@mamep2026/data-conversion";
import { childDataType } from "../rows/child-register";
import { readRegisterBit } from "../rows/bit-register";
import { rowDataTypeError } from "../validation/type-validation";
import type { ImportContext, CsvRecord } from "./prepare";

function setBitText(
  row: RegisterRow,
  field: "bitNames" | "bitComments",
  index: number,
  bit: number,
  value: string,
) {
  if (!value) return;
  const slots = (row[field] ??= Array.from(
    { length: row.registerCount },
    () => null,
  ));
  const bits = (slots[index] ??= Array.from(
    { length: BITS_PER_REGISTER },
    () => "",
  ));
  bits[bit] = value;
}

function restoreChild(
  ctx: ImportContext,
  row: RegisterRow,
  source: CsvRecord,
  used: Set<string>,
  word: boolean,
) {
  const { sheet, resolver, radix, issues } = ctx;
  const { record, get } = source;
  const layout = sheet.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
  if (layout.scalarTypes) return false;
  const address = parseRegisterAddressDraft(get("address"), radix, layout);
  if (!address.ok || (address.value && address.value.count !== 1)) return false;
  const base = row.addressValue?.value;
  const index =
    base === undefined || !address.value
      ? base === undefined && !address.value && row.registerCount === 1
        ? 0
        : -1
      : (address.value.value - base) / layout.stride;
  if (!Number.isInteger(index) || index < 0 || index >= row.registerCount)
    return false;
  const bit = word ? -1 : Number(get("bit"));
  if (
    !word &&
    (!/^\d+$/.test(get("bit")) ||
      bit >= BITS_PER_REGISTER ||
      childDataType(row, index) !== "binary")
  )
    return false;
  const key = row.rowId + "/" + index + "/" + bit;
  if (used.has(key)) return false;
  let expected = "";
  if (word) {
    const meta = row.registers?.[index];
    if (!meta) return false;
    meta.name = get("name");
    meta.comment = get("comment");
    const type = get("type").trim();
    if (type) {
      if (
        isBuiltinDataType(type) &&
        !rowDataTypeError(
          sheet.type,
          { dataType: type, registerCount: 1 },
          resolver,
          layout,
        )
      )
        meta.dataType = type;
      else issues.push({ record, field: "Type", code: "default" });
    }
    const value = row.registerValues?.[index]?.value;
    if (value !== undefined) expected = formatRawValue(value, meta.dataType);
  } else {
    setBitText(row, "bitNames", index, bit, get("name"));
    setBitText(row, "bitComments", index, bit, get("comment"));
    expected = String(readRegisterBit(row, index, bit) ?? "");
  }
  if (get("data") !== expected && get("data") !== "")
    issues.push({ record, field: "Data", code: "conflict" });
  used.add(key);
  return true;
}

/** Resolve word types before validating bits, even when the file is sorted. */
export function* restoreChildren(
  ctx: ImportContext,
  groups: Map<string, RegisterRow | null>,
  children: CsvRecord[],
) {
  const used = new Set<string>();
  for (const kind of ["word", "bit"]) {
    for (const [index, source] of children.entries()) {
      if (index > 0 && index % 1024 === 0) yield;
      if (source.get("rowtype").trim().toLowerCase() !== kind) continue;
      const row = groups.get(source.get("groupid").trim());
      if (!row || !restoreChild(ctx, row, source, used, kind === "word"))
        ctx.issues.push({
          record: source.record,
          field: kind === "word" ? "Word" : "Bit",
          code: "child",
        });
    }
  }
}
