import { createMamepError } from "@mamep2026/domain";
import type { RegisterSheet, RequestRoute } from "@mamep2026/domain";
import type { CommunicationHost, HostIdentity, PluginHost } from "./host";
import {
  protocolForSheetType,
  tableTypeContributionForSheet,
  type TableTypeContribution,
  type ToolbarActionContribution,
} from "./plugin/plugin-registries";

type RequestRouteHost = HostIdentity &
  PluginHost &
  Pick<CommunicationHost, "getCommProperties">;

/**
 * 表类型对应的请求协议。
 *
 * 核心保持寄存器同时支持内置 RTU/TCP，必须使用当前连接的传输协议；
 * 其他表类型由已注册的 codec 决定协议。
 */
function requestProtocolForSheetType(
  host: RequestRouteHost,
  sheetType: string,
): string {
  const tableTypes =
    host.pluginRegistry?.getContributions<TableTypeContribution>("tableType") ??
    [];
  if (sheetType === "holding-register") {
    return host.getCommProperties().protocol;
  }
  return protocolForSheetType(
    sheetType,
    tableTypes,
    host.capabilities?.protocolExtensions ?? [],
  );
}

/** 从表自身配置解析设备请求路由；地址使用表配置，协议使用当前连接快照。 */
export function requestRouteForSheet(
  host: RequestRouteHost,
  sheet: Pick<RegisterSheet, "type" | "slaveAddress"> &
    Partial<Pick<RegisterSheet, "addressTransform">>,
): RequestRoute {
  return {
    unitAddress: sheet.slaveAddress,
    protocol: requestProtocolForSheetType(host, sheet.type),
    addressTransform: sheet.addressTransform
      ? {
          ...sheet.addressTransform,
          ...(sheet.addressTransform.parameters
            ? { parameters: { ...sheet.addressTransform.parameters } }
            : {}),
        }
      : null,
  };
}

/**
 * 工具栏动作的请求路由。
 *
 * 未声明目标表的动作属于设备级命令（例如厂商确定指令），适用于所有表，
 * 并按当前连接的标准 Modbus 路由执行：不使用当前表类型的 codec，也不套用表级地址
 * 变换。声明了目标表的动作仍按表解析协议。
 */
export function requestRouteForToolbarAction(
  host: RequestRouteHost,
  sheet: Pick<RegisterSheet, "type" | "slaveAddress" | "addressTransform">,
  action: Pick<
    ToolbarActionContribution,
    "targetTableType" | "targetTableTypes"
  >,
): RequestRoute {
  if (
    action.targetTableType === undefined &&
    action.targetTableTypes === undefined
  ) {
    return requestRouteForSheet(host, {
      type: "holding-register",
      slaveAddress: sheet.slaveAddress,
    });
  }
  return requestRouteForSheet(host, sheet);
}

/** 插件表类型是否声明禁用写入（协议不支持写）。 */
export function sheetWriteDisabled(
  host: RequestRouteHost,
  sheet: Pick<RegisterSheet, "type">,
): boolean {
  const tableTypes =
    host.pluginRegistry?.getContributions<TableTypeContribution>("tableType") ??
    [];
  return (
    tableTypeContributionForSheet(sheet.type, tableTypes)?.payload
      .writeDisabled === true
  );
}

/** Recheck the active communication contributions immediately before dispatch. */
export function sheetRouteError(host: RequestRouteHost, sheet: RegisterSheet) {
  if (sheet.type === "holding-register" && !sheet.addressTransform?.enabled)
    return null;
  const protocol = requestProtocolForSheetType(host, sheet.type);
  if (!protocol)
    return createMamepError({
      code: "REQUEST_ROUTE_PROTOCOL_MISMATCH",
      category: "capability",
      userMessageKey: "errors.requestRouteProtocolMismatch",
      technicalMessage: `No active protocol for table ${sheet.type}`,
    });
  if (!sheet.addressTransform?.enabled) return null;
  const transforms =
    host.pluginRegistry?.getContributions<{ id: string; protocol: string }>(
      "addressTransform",
    ) ?? [];
  if (
    transforms.some(
      ({ payload }) =>
        payload.id === sheet.addressTransform?.transformId &&
        (payload.protocol === protocol ||
          payload.protocol === host.getCommProperties().protocol),
    )
  )
    return null;
  return createMamepError({
    code: "ADDRESS_TRANSFORM_INVALID",
    category: "validation",
    userMessageKey: "errors.addressTransformInvalid",
    technicalMessage: `Address transform unavailable: ${sheet.addressTransform.transformId}`,
  });
}

/** 为批量构建轮询目标提供表类型 → 协议解析器。 */
export function requestProtocolResolver(
  host: RequestRouteHost,
): (sheetType: string) => string {
  return (sheetType) => requestProtocolForSheetType(host, sheetType);
}
