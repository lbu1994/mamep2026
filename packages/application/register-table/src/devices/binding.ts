import {
  createEmptyRow,
  createRegisterSubRowMeta,
  isBuiltinDataType,
  type RegisterRow,
  type RegisterSheet,
  type RegisterSubRowMeta,
  type DeviceOverride,
  type RowDefinition,
} from "@mamep2026/domain";
import {
  formatRegisterAddressRange,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";
import { commitAddress } from "../validation/address";
import {
  applyReadValueToRow,
  applyReadValuesToRow,
} from "../operations/row-operations";
import { bitInfo, type DeviceIndex, type DeviceItem } from "./index-map";
import { rowDataTypeError } from "../validation/type-validation";

export type MatchMode = "all" | "empty" | "upgrade" | "link" | "detach";
export function unlinkDefinition(
  meta?: RowDefinition,
): RowDefinition | undefined {
  if (!meta) return;
  const { unit, wordOrder, byteOrder } = meta;
  return unit || wordOrder || byteOrder
    ? { unit, wordOrder, byteOrder }
    : undefined;
}
export function detachRow(row: RegisterRow): RegisterRow {
  return {
    ...row,
    definition: unlinkDefinition(row.definition),
    registers:
      row.registers?.map((r) => ({
        ...r,
        definition: unlinkDefinition(r.definition),
      })) ?? null,
  };
}
export function rowConfigChanged(a: RegisterRow, b: RegisterRow) {
  return (
    a.addressValue?.value !== b.addressValue?.value ||
    a.registerCount !== b.registerCount ||
    a.dataType !== b.dataType ||
    a.definition?.byteOrder !== b.definition?.byteOrder ||
    a.definition?.wordOrder !== b.definition?.wordOrder
  );
}
export function refreshDeviceData(
  old: RegisterRow,
  row: RegisterRow,
  sheet: RegisterSheet,
  resolver: DataTypeResolver,
): RegisterRow {
  if (!rowConfigChanged(old, row)) return row;
  const next = { ...row, pollingEnabled: false };
  if (
    old.registerCount !== row.registerCount ||
    old.addressValue?.value !== row.addressValue?.value
  )
    return { ...next, cellText: "", registerValues: null };
  const values = old.registerValues?.map((v) => v.value);
  if (!values?.length) return next;
  const result =
    values.length === 1
      ? applyReadValueToRow(next, values[0] ?? 0, resolver, sheet.addressLayout)
      : applyReadValuesToRow(next, values, sheet.addressLayout, resolver);
  if (!result.ok)
    throw Error(result.error.technicalMessage ?? result.error.code);
  return result.value;
}
function meta(
  index: DeviceIndex,
  item: DeviceItem,
  offset?: number,
): RowDefinition {
  if (index.definitionMode === "identity")
    return {
      id: item.register.id,
      ...(offset !== undefined ? { offset } : {}),
    };
  return {
    id: item.register.id,
    offset,
    unit: item.register.unit,
    byteOrder: item.register.byteOrder ?? index.device.byteOrder,
    wordOrder: item.register.wordOrder ?? index.device.wordOrder,
  };
}
function wordType(item: DeviceItem) {
  if (item.binaryWords) return "binary";
  return item.count === 1 && isBuiltinDataType(item.dataType)
    ? item.dataType
    : "hex";
}
function wordMeta(
  index: DeviceIndex,
  address: number,
  old: RegisterSubRowMeta | undefined,
  keep: boolean,
): RegisterSubRowMeta {
  const item = index.containing(address);
  if (keep && old && old.definition?.id !== item?.register.id)
    return { ...old, definition: unlinkDefinition(old.definition) };
  if (!item)
    return { ...createRegisterSubRowMeta("hex"), comment: old?.comment ?? "" };
  const offset = (address - item.address) / index.stride;
  const single = item.count === 1;
  const definition = meta(index, item, offset);
  const overrides = keep ? old?.definition?.overrides : undefined;
  definition.overrides = overrides;
  return {
    name:
      old && overrides?.includes("name")
        ? old.name
        : item.name + (single ? "" : " [" + offset + "]"),
    comment: old?.comment ?? "",
    definition,
    dataType:
      old && overrides?.includes("dataType") ? old.dataType : wordType(item),
  };
}
function decorateWords(
  row: RegisterRow,
  index: DeviceIndex,
  keep: boolean,
  fields?: ReadonlySet<DeviceOverride>,
) {
  const base = row.addressValue?.value;
  if (base === undefined) return row;
  const registers =
    row.registerCount > 1
      ? Array.from({ length: row.registerCount }, (_, i) => {
          const word = wordMeta(
            index,
            base + i * index.stride,
            row.registers?.[i],
            keep,
          );
          const old = row.registers?.[i];
          if (fields && old) {
            const overrides: DeviceOverride[] = [];
            for (const key of ["name", "dataType"] as const) {
              if (fields.has(key) || old[key] === word[key]) continue;
              overrides.push(key);
              if (key === "name") word.name = old.name;
              else word.dataType = old.dataType;
            }
            if (word.definition) word.definition.overrides = overrides;
          }
          return word;
        })
      : null;
  let bits = false;
  const names = Array.from({ length: row.registerCount }, (_, i) => {
    const def = registers?.[i]?.definition ?? row.definition;
    const r = index.byId.get(def?.id ?? "")?.register;
    if (!r?.bits?.length && !r?.bitFields?.length)
      return keep ? (row.bitNames?.[i] ?? null) : null;
    bits = true;
    return Array.from(
      { length: 16 },
      (_, b) => bitInfo(index, def, def?.offset ?? i, b)?.name ?? "",
    );
  });
  return { ...row, registers, bitNames: bits || keep ? names : null };
}
export function applyDefinition(
  sheet: RegisterSheet,
  row: RegisterRow,
  item: DeviceItem,
  index: DeviceIndex,
  resolver: DataTypeResolver,
  mode: MatchMode = "all",
  fields?: ReadonlySet<DeviceOverride>,
): RegisterRow {
  const next = meta(index, item);
  const identity = index.definitionMode === "identity";
  const keep = (key: DeviceOverride) =>
    mode === "upgrade"
      ? !!row.definition?.overrides?.includes(key)
      : fields
        ? !fields.has(key)
        : mode === "empty" &&
          !!(key === "name"
            ? row.name
            : key === "dataType"
              ? row.dataType
              : row.definition?.[key]);
  if (!identity)
    for (const key of ["unit", "byteOrder", "wordOrder"] as const)
      if (keep(key)) Object.assign(next, { [key]: row.definition?.[key] });
  const name = keep("name") ? row.name : item.name;
  let dataType = keep("dataType") ? row.dataType : item.dataType;
  if (
    !identity &&
    !resolver.isKnown(dataType) &&
    !isBuiltinDataType(dataType)
  ) {
    next.originalType = dataType;
    if (
      !sheet.addressLayout?.scalarTypes &&
      index.allowHex !== false &&
      resolver.isValidRegisterCount("hex", item.count)
    )
      dataType = "hex";
  }
  const overrides: DeviceOverride[] = [];
  if (name !== item.name) overrides.push("name");
  if (!next.originalType && dataType !== item.dataType)
    overrides.push("dataType");
  if (!identity)
    for (const key of ["unit", "byteOrder", "wordOrder"] as const)
      if (keep(key) && next[key] !== meta(index, item)[key]) overrides.push(key);
  next.overrides = overrides;
  const draft = formatRegisterAddressRange(
    item.address,
    sheet.addressLayout?.scalarTypes ? 1 : item.count,
    sheet.registerRadix,
    sheet.addressLayout,
  );
  const committed = commitAddress(
    { ...row, dataType, name, definition: next },
    draft,
    sheet.registerRadix,
    sheet.addressLayout,
    resolver,
  );
  if (!committed.ok)
    throw Error(committed.error.technicalMessage ?? committed.error.code);
  const aligned =
    sheet.addressLayout?.scalarTypes && next.originalType
      ? { ...committed.value, registerCount: item.count }
      : committed.value;
  const result = decorateWords(aligned, index, mode === "upgrade", fields);
  if (next.originalType && dataType !== "hex" && oldRangeMatches(row, result)) {
    return {
      ...result,
      registerValues: row.registerValues,
      cellText: row.cellText,
      pollingEnabled: false,
    };
  }
  const issue = rowDataTypeError(
    sheet.type,
    result,
    resolver,
    sheet.addressLayout,
  );
  if (issue && !next.originalType)
    throw Error(item.register.id + ": " + issue.code);
  return refreshDeviceData(row, result, sheet, resolver);
}
export function matchAddress(
  sheet: RegisterSheet,
  old: RegisterRow,
  edited: RegisterRow,
  index: DeviceIndex,
  resolver: DataTypeResolver,
): RegisterRow {
  const item = index.byAddress.get(edited.addressValue?.value ?? -1);
  if (
    item &&
    (edited.registerCount === 1 || edited.registerCount === item.count)
  )
    return applyDefinition(sheet, old, item, index, resolver);
  const empty = createEmptyRow(sheet.type, sheet.addressLayout);
  const row = {
    ...edited,
    name: "",
    definition: undefined,
    dataType: empty.dataType,
    bitNames: null,
  };
  return refreshDeviceData(
    old,
    decorateWords(row, index, false),
    sheet,
    resolver,
  );
}
export function matchSheet(
  sheet: RegisterSheet,
  index: DeviceIndex | undefined,
  resolver: DataTypeResolver,
  mode: MatchMode,
  selected?: ReadonlySet<string>,
  fields?: Map<string, Set<DeviceOverride>>,
): RegisterSheet {
  const rows = sheet.rows.map((row) => {
    if (selected && !selected.has(row.rowId)) return row;
    if (!index || mode === "detach" || mode === "link") return detachRow(row);
    if (mode === "upgrade" && !row.definition?.id) {
      if (row.registers?.some((r) => r.definition?.id))
        return decorateWords(row, index, true);
      return row;
    }
    const item =
      mode === "upgrade"
        ? index.byId.get(row.definition?.id ?? "")
        : index.byAddress.get(row.addressValue?.value ?? -1);
    if (!item || (mode !== "upgrade" && item.count !== row.registerCount))
      return mode === "upgrade" ||
        sheet.device?.deviceId !== index.device.id ||
        sheet.device?.pluginId !== index.binding.pluginId
        ? detachRow(row)
        : row;
    return applyDefinition(
      sheet,
      row,
      item,
      index,
      resolver,
      mode,
      fields?.get(row.rowId),
    );
  });
  return { ...sheet, device: index?.binding, rows, updatedAt: Date.now() };
}
export function trackOverrides(
  current: RegisterRow,
  updated: RegisterRow,
  index: DeviceIndex,
): RegisterRow {
  if (
    updated.registers &&
    current.registers !== updated.registers &&
    current.definition === updated.definition
  ) {
    const registers = updated.registers.map((word, i) => {
      const old = current.registers?.[i],
        def = word.definition;
      if (!def?.id || old === word || old?.definition !== def) return word;
      const item = index.byId.get(def.id);
      if (!item) return word;
      const overrides: DeviceOverride[] = [];
      if (
        word.name !==
        item.name + (item.count === 1 ? "" : " [" + (def.offset ?? 0) + "]")
      )
        overrides.push("name");
      if (word.dataType !== wordType(item)) overrides.push("dataType");
      return { ...word, definition: { ...def, overrides } };
    });
    updated = { ...updated, registers };
  }
  if (
    current === updated ||
    !updated.definition?.id ||
    current.definition !== updated.definition
  )
    return updated;
  const item = index.byId.get(updated.definition.id);
  if (!item) return updated;
  if (current.name === updated.name && current.dataType === updated.dataType)
    return updated;
  const flags = new Set(updated.definition.overrides);
  if (updated.name !== item.name) flags.add("name");
  else flags.delete("name");
  const typeChanged = updated.dataType !== current.dataType;
  if (typeChanged) {
    if (updated.dataType !== item.dataType) flags.add("dataType");
    else flags.delete("dataType");
  }
  return {
    ...updated,
    definition: {
      ...updated.definition,
      originalType: typeChanged ? undefined : updated.definition.originalType,
      overrides: [...flags],
    },
  };
}

function oldRangeMatches(old: RegisterRow, row: RegisterRow) {
  return (
    old.addressValue?.value === row.addressValue?.value &&
    old.registerCount === row.registerCount
  );
}
