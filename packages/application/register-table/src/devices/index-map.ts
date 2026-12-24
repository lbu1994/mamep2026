import {
  coreTableTypeMeta,
  definitionCount,
  definitionType,
  deviceText,
  type DeviceDefinitionMode,
  type DeviceDescription,
  type DeviceCategory,
  type DeviceRegisterDefinition,
  type DeviceBinding,
  type RegisterSheet,
  type RowDefinition,
  type DefinitionValue,
} from "@mamep2026/domain";
function hasDeviceBits(register: DeviceRegisterDefinition) {
  return !!(register.bits?.length || register.bitFields?.length);
}
function identityRegister(
  register: DeviceRegisterDefinition,
): DeviceRegisterDefinition {
  return {
    id: register.id,
    address: register.address,
    name: register.name,
    ...(register.description !== undefined
      ? { description: register.description }
      : {}),
    ...(register.aliases !== undefined ? { aliases: register.aliases } : {}),
    ...(register.categories !== undefined
      ? { categories: register.categories }
      : {}),
    ...(register.documentationId !== undefined
      ? { documentationId: register.documentationId }
      : {}),
  };
}
function defaultTypeWidth(type: string) {
  return type.endsWith("64") ? 4 : type.endsWith("32") ? 2 : 1;
}
export interface DeviceItem {
  binaryWords?: boolean;
  register: DeviceRegisterDefinition;
  name: string;
  address: number;
  count: number;
  dataType: string;
  description: string;
}
export interface DeviceIndex {
  allowHex?: boolean;
  device: DeviceDescription;
  binding: DeviceBinding;
  definitionMode: DeviceDefinitionMode;
  language: string;
  stride: number;
  items: DeviceItem[];
  byId: Map<string, DeviceItem>;
  byAddress: Map<number, DeviceItem>;
  containing: (address: number) => DeviceItem | undefined;
  search: (query: string, limit?: number) => DeviceItem[];
}
export function local(d: DeviceDescription, language: string) {
  return (v: Parameters<typeof deviceText>[0]) =>
    deviceText(v, language, d.defaultLanguage);
}
export function enumValues(d: DeviceDescription, r: DefinitionValue) {
  return r.enum ?? (r.enumRef ? d.enums?.[r.enumRef] : undefined);
}
export function enumText(
  d: DeviceDescription,
  r: DefinitionValue,
  language: string,
) {
  return Object.entries(enumValues(d, r) ?? {})
    .map(([v, s]) => v + ": " + deviceText(s, language, d.defaultLanguage))
    .join(", ");
}
function describe(
  d: DeviceDescription,
  r: DeviceRegisterDefinition,
  language: string,
) {
  return [
    deviceText(r.description, language, d.defaultLanguage),
    enumText(d, r, language),
    ...(["min", "max", "default"] as const).map((key) =>
      r[key] === undefined
        ? ""
        : key.charAt(0).toUpperCase() + key.slice(1) + ": " + r[key],
    ),
  ]
    .filter(Boolean)
    .join(" · ");
}
export function categoryNames(
  nodes: DeviceCategory[],
  path = "",
  map = new Map<string, string>(),
) {
  for (const node of nodes) {
    const value = path + " " + JSON.stringify(node.name);
    map.set(node.id, value);
    categoryNames(node.children ?? [], value, map);
  }
  return map;
}
export function buildDeviceIndex(
  device: DeviceDescription,
  pluginId: string,
  sheet: Pick<RegisterSheet, "type" | "addressLayout"> & {
    definitionMode: DeviceDefinitionMode;
  },
  language: string,
  allowBinary = true,
): DeviceIndex {
  const translate = local(device, language);
  const stride = sheet.addressLayout?.stride ?? 1;
  const items = collectItems(device, sheet, language, allowBinary);
  const byId = new Map(items.map((item) => [item.register.id, item]));
  const byAddress = new Map(items.map((item) => [item.address, item]));
  const sorted = [...items].sort((a, b) => a.address - b.address);
  let corpus: string[] | undefined;
  function searchable() {
    const categories = categoryNames(device.categories ?? []);
    return items.map(({ register: r, address, dataType }) => {
      const fields = [r, ...(r.bits ?? []), ...(r.bitFields ?? [])];
      return [
        address,
        "0x" + address.toString(16),
        "0x" + address.toString(16).padStart(4, "0"),
        dataType,
        r.dataType,
        ...(r.aliases ?? []),
        ...(r.categories ?? []).map((id) => categories.get(id)),
        JSON.stringify(r.description),
        ...fields.map((f) => JSON.stringify([f.name, enumValues(device, f)])),
      ]
        .join(" ")
        .toLowerCase();
    });
  }
  return {
    device,
    language,
    definitionMode: sheet.definitionMode,
    stride,
    items,
    byId,
    byAddress,
    binding: {
      pluginId,
      deviceId: device.id,
      version: device.version,
      displayName: translate(device.name),
    },
    containing(address) {
      let low = 0,
        high = sorted.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if ((sorted[mid]?.address ?? Infinity) <= address) low = mid + 1;
        else high = mid;
      }
      const found = sorted[low - 1];
      return found && address < found.address + found.count * stride
        ? found
        : undefined;
    },
    search(query, limit = items.length) {
      const q = query.trim().toLowerCase();
      if (!q) return items.slice(0, limit);
      corpus ??= searchable();
      const matches: DeviceItem[] = [];
      const exact = /^(?:0x[0-9a-f]+|[0-9]+)$/.test(q)
        ? byAddress.get(Number(q))
        : undefined;
      if (exact && limit > 0) matches.push(exact);
      for (const [i, item] of items.entries()) {
        if (matches.length >= limit) break;
        if (item !== exact && corpus[i]?.includes(q)) matches.push(item);
        if (matches.length >= limit) break;
      }
      return matches;
    },
  };
}
export function bitInfo(
  index: DeviceIndex,
  definition: RowDefinition | undefined,
  word: number,
  bit: number,
) {
  const item = index.byId.get(definition?.id ?? "");
  if (!item) return;
  const r = item.register;
  const one = r.bits?.find((b) => (b.word ?? 0) === word && b.bit === bit);
  const field = r.bitFields?.find(
    (b) =>
      (b.word ?? 0) === word && bit >= b.startBit && bit < b.startBit + b.width,
  );
  const entry = one ?? field;
  if (!entry) return;
  return {
    name:
      local(index.device, index.language)(entry.name) +
      (field ? " [" + (bit - field.startBit) + "]" : ""),
    description:
      (field
        ? "Bit " +
          field.startBit +
          "–" +
          (field.startBit + field.width - 1) +
          ": "
        : "") + enumText(index.device, entry, index.language),
  };
}

function collectItems(
  device: DeviceDescription,
  sheet: Pick<RegisterSheet, "type" | "addressLayout"> & {
    definitionMode: DeviceDefinitionMode;
  },
  language: string,
  allowBinary: boolean,
) {
  const translate = local(device, language);
  const defaultType =
    sheet.addressLayout?.scalarTypes?.[0]?.type ??
    sheet.addressLayout?.defaultDataType ??
    coreTableTypeMeta(sheet.type)?.defaultDataType ??
    "hex";
  const identity = sheet.definitionMode === "identity";
  const items: DeviceItem[] = Object.values(device.addressSpaces)
    .filter((s) => s.tableTypes.includes(sheet.type))
    .flatMap((s) =>
      s.registers.map((register) => {
        const address = Number(register.address);
        if (identity)
          return {
            register: identityRegister(register),
            name: translate(register.name),
            address,
            count: defaultTypeWidth(defaultType),
            dataType: defaultType,
            description: deviceText(
              register.description,
              language,
              device.defaultLanguage,
            ),
          };
        return {
          register,
          name: translate(register.name),
          address,
          count: definitionCount(register),
          dataType:
            allowBinary &&
            !sheet.addressLayout?.scalarTypes &&
            hasDeviceBits(register)
              ? definitionCount(register) > 4
                ? "hex"
                : "binary"
              : definitionType(register, defaultType),
          binaryWords:
            allowBinary &&
            !sheet.addressLayout?.scalarTypes &&
            hasDeviceBits(register),
          description: describe(device, register, language),
        };
      }),
    );
  return items;
}
