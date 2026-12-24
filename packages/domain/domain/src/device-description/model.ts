import type { DataType } from "../workspace/workspace-model";

export type DeviceText = string | Record<string, string>;
export type DeviceEnum = Record<string, DeviceText>;
export interface DeviceOrder {
  byteOrder?: "big" | "little" | undefined;
  wordOrder?: "high-first" | "low-first" | undefined;
}
export interface DeviceBinding {
  pluginId: string;
  deviceId: string;
  version: string;
  displayName: string;
}
/** How a table type consumes register definitions: full value semantics or identity only. */
export type DeviceDefinitionMode = "value" | "identity";
export type DeviceOverride =
  "name" | "dataType" | "unit" | "byteOrder" | "wordOrder";
export interface RowDefinition extends DeviceOrder {
  id?: string | undefined;
  offset?: number | undefined;
  unit?: string | undefined;
  originalType?: string | undefined;
  overrides?: DeviceOverride[] | undefined;
}
export interface DefinitionValue {
  name: DeviceText;
  enum?: DeviceEnum | undefined;
  enumRef?: string | undefined;
}
export interface DeviceBitDefinition extends DefinitionValue {
  word?: number | undefined;
  bit: number;
}
export interface DeviceBitFieldDefinition extends DefinitionValue {
  word?: number | undefined;
  startBit: number;
  width: number;
}
export interface DeviceRegisterDefinition extends DeviceOrder, DefinitionValue {
  id: string;
  address: number | string;
  count?: number | undefined;
  dataType?: string | undefined;
  unit?: string | undefined;
  description?: DeviceText | undefined;
  scale?: number | undefined;
  min?: number | string | undefined;
  max?: number | string | undefined;
  default?: number | string | undefined;
  aliases?: string[] | undefined;
  categories?: string[] | undefined;
  bits?: DeviceBitDefinition[] | undefined;
  bitFields?: DeviceBitFieldDefinition[] | undefined;
  documentationId?: string | undefined;
  extensions?: Record<string, unknown> | undefined;
}
export interface DeviceCategory {
  id: string;
  name: DeviceText;
  children?: DeviceCategory[] | undefined;
}
export interface DeviceAddressSpace {
  tableTypes: string[];
  registers: DeviceRegisterDefinition[];
}
export interface DeviceDocumentation {
  id: string;
  title: string;
  markdown: string;
}
export interface DeviceDescription extends DeviceOrder {
  schemaVersion: 0;
  publisher: string;
  id: string;
  name: DeviceText;
  version: string;
  addressSpaces: Record<string, DeviceAddressSpace>;
  vendor?: string | undefined;
  model?: string | undefined;
  description?: DeviceText | undefined;
  defaultLanguage?: string | undefined;
  categories?: DeviceCategory[] | undefined;
  enums?: Record<string, DeviceEnum> | undefined;
  documentation?: DeviceDocumentation[] | undefined;
  extensions?: Record<string, unknown> | undefined;
  $schema?: string | undefined;
}
export interface DeviceIdentity {
  pluginId: string;
  deviceId: string;
}
export function deviceText(
  text: DeviceText | undefined,
  language: string,
  fallback?: string,
): string {
  if (!text || typeof text === "string") return text ?? "";
  return (
    text[language] ??
    text[fallback ?? ""] ??
    text["en-US"] ??
    Object.values(text)[0] ??
    ""
  );
}
export function definitionType(
  r: DeviceRegisterDefinition,
  defaultType: DataType,
): DataType {
  const type = r.dataType ?? defaultType;
  if (!/^u?int(16|32|64)$/.test(type)) return type;
  return (
    (type.startsWith("u") ? "unsigned" : "signed") +
    (!r.scale || r.scale === 1 ? "" : "-" + r.scale)
  );
}
export function definitionCount(r: DeviceRegisterDefinition): number {
  return (
    r.count ??
    (r.dataType?.endsWith("64") ? 4 : r.dataType?.endsWith("32") ? 2 : 1)
  );
}
export function devicePluginId(d: Pick<DeviceDescription, "publisher" | "id">) {
  return "device-" + d.publisher + "--" + d.id;
}
export function sameDevice(a?: DeviceIdentity, b?: DeviceIdentity) {
  return !!a && a.pluginId === b?.pluginId && a.deviceId === b.deviceId;
}
