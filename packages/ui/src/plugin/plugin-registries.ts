/**
 * command / dataType 贡献点消费方（docs/architecture/ports/plugin-api/插件契约.md §3）。
 * 聚合贡献为只读注册表（查询用）；handler / 解析由插件 runtime 提供。
 */
import type { Contribution } from "@mamep2026/plugin-api";
import { type RegisterAddressLayout, basicTablesProtocolId, isBasicSheetType } from "@mamep2026/domain";

/** command 贡献 payload（声明式；handler 随插件 runtime 提供）。 */
export interface CommandContribution {
  id: string;
  titleKey: string;
}

/** dataType 贡献 payload（声明式；parse/format 由插件 resolver 提供）。 */
export interface DataTypeContribution {
  id: string;
  titleKey: string;
}

/** settings 贡献 payload（声明式标题；组件随插件 runtime 提供）。 */
export interface SettingsContribution {
  id: string;
  titleKey: string;
}

/** toolbarAction 贡献 payload（声明式；handler 随插件 runtime 提供）。 */
export interface ToolbarActionContribution {
  id: string;
  titleKey: string;
  icon?: string;
  scope?: "table-toolbar";
  placement?: "toolbar" | "communication-menu";
  targetTableType?: string;
  targetTableTypes?: string[];
  requiresConfirm?: boolean;
  /** 需要二次确认的动作须提供可解析的确认文案。 */
  confirmKey?: string;
}

/** tableType 贡献 payload（声明式；createDefaultRow 等交互随插件 runtime）。 */
export interface TableTypeContribution {
  id: string;
  protocolId: string;
  titleKey: string;
  columns?: string[];
  rowActions?: string[];
  addressLayout?: RegisterAddressLayout;
  /** 地址别名列声明；运行时 format/parse 由插件 activate 注册。 */
  addressAlias?: {
    id: string;
    titleKey: string;
    addressTitleKey?: string;
  };
  hiddenTypeOptions?: string[];
  /** 存在时类型菜单只显示这些具体数据类型 ID。 */
  allowedTypeOptions?: string[];
  /** 只影响渲染：隐藏指定的核心列（如 "type"）。 */
  hiddenColumns?: string[];
  /** 该表对应协议不支持写入；宿主据此隐藏写入入口。 */
  writeDisabled?: boolean;
}

/** protocolExtension 贡献 payload（声明式；codec 经插件 activate 注册进会话）。 */
export interface ProtocolExtensionContribution {
  protocolId: string;
  titleKey: string;
}

/** addressTransform 贡献 payload（声明式；apply/validate 经 activate 注册）。 */
export interface AddressTransformContribution {
  id: string;
  protocol: string;
  titleKey?: string;
  defaultConfig?: {
    enabled: boolean;
    parameters?:
      Readonly<Record<string, string | number | boolean>> | undefined;
  };
}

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
  const protocol =
    tableTypeContributionForSheet(sheetType, tableTypes)?.payload.protocolId;
  if (protocol === undefined) return "";
  return supportedProtocols.includes(protocol) ? protocol : "";
}

/** 命令分发注册表：把插件 command 贡献（数组）聚合为 id → 元数据映射。 */
export function buildCommandRegistry(
  contributions: readonly Contribution<CommandContribution[]>[],
): Map<string, CommandContribution> {
  const registry = new Map<string, CommandContribution>();
  for (const contribution of contributions) {
    for (const payload of contribution.payload) {
      registry.set(payload.id, payload);
    }
  }
  return registry;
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
