import {
  coreTableTypeMeta,
  definitionCount,
  definitionType,
  devicePluginId,
  isTableDataTypeSupported,
  pluginNamePattern,
  validPluginUnitCount,
  type DefinitionValue,
  type DeviceCategory,
  type DeviceDefinitionMode,
  type DeviceDescription,
  type DeviceRegisterDefinition,
  type RegisterAddressLayout,
} from "@mamep2026/domain";
import { deviceInputIssues } from "./input";
import { deviceDescriptionSchema } from "./schema";
import { resourceSize, RESOURCE_LIMITS } from "../resources/resources";

export interface DeviceTable {
  layout?: RegisterAddressLayout | undefined;
  allowedTypeOptions?: string[] | undefined;
  hiddenTypeOptions?: string[] | undefined;
  definitionMode: DeviceDefinitionMode;
}
export interface DeviceEnvironment {
  table?: (id: string) => DeviceTable | undefined;
  units?: (id: string) => number | null;
}
export interface DeviceValidationIssue {
  path: string;
  message: string;
}
type Report = (path: string, message: string) => void;
type Interval = { start: number; end: number; id: string; path: string };
function checkEnum(
  d: DeviceDescription,
  item: DefinitionValue,
  path: string,
  width: number,
  signed: boolean,
  error: Report,
) {
  if (item.enumRef && item.enum) error(path, "Use enum or enumRef, not both");
  const values = item.enumRef ? d.enums?.[item.enumRef] : item.enum;
  if (item.enumRef && !Object.hasOwn(d.enums ?? {}, item.enumRef))
    error(path, "Unknown enum " + item.enumRef);
  if (!values) return;
  const keys = Object.keys(values);
  if (!keys.length) error(path, "Empty enum");
  const limit = 1n << BigInt(signed ? width - 1 : width);
  for (const key of keys) {
    if (
      key.length > 21 ||
      BigInt(key) >= limit ||
      BigInt(key) < (signed ? -limit : 0n)
    )
      error(path, "Enum outside field width: " + key);
  }
}
function checkRegister(
  d: DeviceDescription,
  r: DeviceRegisterDefinition,
  p: string,
  count: number,
  error: Report,
) {
  const occupied = new Set<number>();
  for (const [kind, items] of [
    ["bits", r.bits],
    ["bitFields", r.bitFields],
  ] as const) {
    for (const [i, b] of (items ?? []).entries()) {
      const path = p + "." + kind + "[" + i + "]";
      const start = "bit" in b ? b.bit : b.startBit,
        width = "bit" in b ? 1 : b.width;
      if (
        (count > 1 && b.word === undefined) ||
        (b.word ?? 0) >= count ||
        start + width > 16
      )
        error(path, "Bit outside word");
      for (let j = start; j < start + width; j++) {
        const index = (b.word ?? 0) * 16 + j;
        if (occupied.has(index)) error(path, "Overlapping bit " + j);
        occupied.add(index);
      }
      checkEnum(d, b, path, width, false, error);
    }
  }
  const type = r.dataType ?? "hex";
  const required =
    type.includes(":") || ["binary", "string", "unix-timestamp"].includes(type);
  if (required && r.count === undefined)
    error(p + ".count", "Explicit count required");
  if (
    !required &&
    type !== "hex" &&
    count !== definitionCount({ ...r, count: undefined })
  )
    error(p + ".count", "Type width mismatch");
  if (
    (type === "binary" && count > 4) ||
    (type === "unix-timestamp" && ![2, 4].includes(count))
  )
    error(p + ".count", "Unsupported width");
  if (type.includes(":") && !validPluginUnitCount(count))
    error(p + ".count", "Invalid plugin unit count");
  if (
    r.scale &&
    r.scale !== 1 &&
    (!/^u?int\d+$/.test(type) || r.enum || r.enumRef)
  )
    error(p + ".scale", "Scale requires an integer without enum");
  if (r.enum || r.enumRef) {
    if (!(
      /^u?int\d+$/.test(type) ||
      (count === 1 && ["hex", "binary"].includes(type))
    ))
      error(p, "Enum requires integer or single raw word");
    else checkEnum(d, r, p, count * 16, type.startsWith("int"), error);
  }
}
function interval(
  table: string,
  r: DeviceRegisterDefinition,
  path: string,
  env: DeviceEnvironment,
  error: Report,
): Interval | undefined {
  const core = coreTableTypeMeta(table),
    custom = env.table?.(table);
  if (!core && !custom) return;
  const layout = custom?.layout;
  const mode = custom?.definitionMode ?? core?.definitionMode ?? "value";
  const widthType =
    layout?.scalarTypes?.[0]?.type ?? layout?.defaultDataType ?? "hex";
  const type = definitionType(
    r,
    core?.defaultDataType ?? widthType,
  );
  const count =
    mode === "identity"
      ? env.units?.(widthType) ??
        definitionCount({ ...r, dataType: widthType, count: undefined })
      : definitionCount(r),
    units = env.units?.(type);
  const start = Number(r.address),
    stride = layout?.stride ?? 1;
  const base = layout?.containingUnit ? start - (start % stride) : start;
  const end = base + count * stride - 1;
  if (end > 2 ** (layout?.bits ?? 16) - 1)
    error(path, "Address outside " + table);
  if (
    mode === "value" &&
    (!isTableDataTypeSupported(table, type) ||
      (type === "bool" && count !== 1) ||
      (core?.bitValue &&
        (r.bits?.length || r.bitFields?.length || r.enum || r.enumRef)) ||
      (type.includes(":") &&
        ((!!core && count !== 1) || (units != null && units !== count))) ||
      (layout?.scalarTypes && !layout.scalarTypes.some((x) => x.type === type)) ||
      custom?.hiddenTypeOptions?.includes(type) ||
      (custom?.allowedTypeOptions && !custom.allowedTypeOptions.includes(type)))
  )
    error(path, "Incompatible type or width for " + table);
  return { start: base, end, id: r.id, path };
}
function checkSpaces(
  d: DeviceDescription,
  env: DeviceEnvironment,
  error: Report,
) {
  const categories = new Set<string>(),
    ids = new Set<string>(),
    docs = new Set<string>();
  function add(set: Set<string>, key: string, path: string) {
    if (set.has(key)) error(path, "Duplicate ID " + key);
    set.add(key);
  }
  function visit(nodes: DeviceCategory[], path: string) {
    for (const [i, c] of nodes.entries()) {
      const at = path + "[" + i + "]";
      add(categories, c.id, at);
      visit(c.children ?? [], at + ".children");
    }
  }
  visit(d.categories ?? [], "categories");
  for (const [i, doc] of (d.documentation ?? []).entries())
    add(docs, doc.id, "documentation[" + i + "]");
  const spaces = new Map<string, Interval[]>();
  for (const [name, space] of Object.entries(d.addressSpaces)) {
    const prefix = "addressSpaces." + name;
    if (new Set(space.tableTypes).size !== space.tableTypes.length)
      error(prefix, "Duplicate table type");
    for (const [i, r] of space.registers.entries()) {
      const p = prefix + ".registers[" + i + "]";
      if (new Set(r.categories).size !== (r.categories?.length ?? 0))
        error(p + ".categories", "Duplicate category");
      add(ids, r.id, p + ".id");
      for (const id of r.categories ?? [])
        if (!categories.has(id))
          error(p + ".categories", "Unknown category " + id);
      if (r.documentationId && !docs.has(r.documentationId))
        error(p + ".documentationId", "Unknown document " + r.documentationId);
      if (Number(r.address) > 0xffffffff)
        error(p + ".address", "Address exceeds 32 bits");
      checkRegister(d, r, p, definitionCount(r), error);
      for (const table of space.tableTypes) {
        const next = interval(table, r, p, env, error);
        if (!next) continue;
        const entries = spaces.get(table) ?? [];
        entries.push(next);
        spaces.set(table, entries);
      }
    }
  }
  for (const [table, rows] of spaces) {
    let last: Interval | undefined;
    for (const row of rows.sort((a, b) => a.start - b.start)) {
      if (last && row.start <= last.end)
        error(
          row.path,
          table +
            " overlap at " +
            row.start +
            ": " +
            row.id +
            " / " +
            last.id +
            " (" +
            last.path +
            ")",
        );
      if (!last || row.end > last.end) last = row;
    }
  }
}
export function deviceIssues(
  device: DeviceDescription,
  env: DeviceEnvironment = {},
) {
  const issues: DeviceValidationIssue[] = [];
  const error: Report = (path, message) => {
    if (issues.length < 100) issues.push({ path, message });
  };
  if (!pluginNamePattern.test(devicePluginId(device)))
    error("id", "Generated plugin ID exceeds 80 characters");
  if (!Object.keys(device.addressSpaces).length)
    error("addressSpaces", "No address spaces");
  checkSpaces(device, env, error);
  return issues;
}
export function parseDevice(
  text: string,
  env: DeviceEnvironment = {},
): DeviceDescription {
  if (
    resourceSize({
      content: text,
      encoding: "utf-8",
      type: "json",
      path: "device.json",
    }) > RESOURCE_LIMITS.package
  )
    throw Error("Device file too large");
  const raw = deviceInputIssues(text);
  if (raw.length) throw Error(raw.join("\n"));
  const decoded: unknown = JSON.parse(text);
  const parsed = deviceDescriptionSchema.safeParse(decoded);
  if (!parsed.success)
    throw Error(
      parsed.error.issues
        .slice(0, 100)
        .map((e) => e.path.join(".") + ": " + e.message)
        .join("\n"),
    );
  const device: DeviceDescription = parsed.data;
  const issues = deviceIssues(device, env);
  if (issues.length)
    throw Error(issues.map((e) => e.path + ": " + e.message).join("\n"));
  return device;
}
