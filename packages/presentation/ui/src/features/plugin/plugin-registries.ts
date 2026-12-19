/**
 * command / dataType 贡献点消费方（docs/architecture/ports/plugin-api/插件契约.md §3）。
 * 聚合贡献为只读注册表（查询用）；handler / 解析由插件 runtime 提供。
 */
import type {
  Contribution,
  PluginContributions,
  PluginCommand,
} from "@mamep2026/plugin-api/host";
import { basicTablesProtocolId, isBasicSheetType } from "@mamep2026/domain";

type Item<K extends keyof PluginContributions> = NonNullable<
  PluginContributions[K]
>[number];
export type DataTypeContribution = Item<"dataTypes">;
export type SettingsContribution = Item<"settingsPages">;
export type TableTypeContribution = Item<"tableTypes">;
export type AddressTransformContribution = Item<"addressTransforms">;
export type MenuCommand = PluginCommand & {
  placement: "toolbar" | "communication-menu";
};

/** 按工作区表类型 `<pluginId>:<tableTypeId>` 查找插件表类型贡献。 */
export function tableTypeContributionForSheet(
  sheetType: string,
  tableTypes: readonly Contribution<TableTypeContribution>[],
): Contribution<TableTypeContribution> | undefined {
  return tableTypes.find(
    ({ pluginId, payload }) =>
      payload.id.length > 0 && sheetType === `${pluginId}:${payload.id}`,
  );
}

/**
 * 表类型 → 会话协议：
 * - 核心 "holding-register" → "rtu"；
 * - 核心基础表 "coil"/"discrete-input"/"input-register" → 基础表 codec 协议 ID
 *   ("modbus-basic-tables:<tableType>", carried by the active RTU/TCP session);
 * - 插件表类型 "<pluginId>:<tableTypeId>" → 查 tableType 贡献的 protocolId；
 * - 目标协议不在平台能力矩阵 protocolExtensions 内 → 返回空协议并阻止通信。
 */
export function protocolForSheetType(
  sheetType: string,
  tableTypes: readonly Contribution<TableTypeContribution>[],
  supportedProtocols: readonly string[],
): string {
  if (sheetType === "holding-register") return "rtu";
  if (isBasicSheetType(sheetType)) {
    const protocol = basicTablesProtocolId(sheetType);
    return supportedProtocols.includes(protocol) ? protocol : "";
  }
  const protocol = tableTypeContributionForSheet(sheetType, tableTypes)?.payload
    .protocolId;
  if (protocol === undefined) return "";
  return supportedProtocols.includes(protocol) ? protocol : "";
}

/** 数据类型注册表：把插件 dataType 贡献聚合为 id → 元数据映射。 */
export function buildDataTypeRegistry(
  contributions: readonly Contribution<DataTypeContribution>[],
): Map<string, DataTypeContribution> {
  const registry = new Map<string, DataTypeContribution>();
  for (const contribution of contributions) {
    registry.set(contribution.payload.id, contribution.payload);
  }
  return registry;
}
