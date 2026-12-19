import type { AddressTransformConfig } from "@mamep2026/domain";
import {
  deviceTransferRequestSchema,
  decodeToolBytes,
  type DeviceTransferRequest,
  type DeviceTransferReply,
} from "@mamep2026/plugin-api/host";
import {
  hostPluginSnapshotSchema,
  type HostPluginSnapshot,
  type StoredSheetCheckRequest,
  storedSheetCheckRequestSchema,
} from "@mamep2026/plugin-api/host";
/**
 * 跨边界 Host 消息协议 v2（docs/TECH_DESIGN.md §22.2、docs/AGENTS.md §23）。
 * Electron（及后续 VSCode Webview）的跨边界消息必须使用版本化 Envelope：
 * protocolVersion / messageId / type / kind / payload；payload 用 Zod 校验，
 * 未知 kind 被拒绝，不允许任意方法名调用。消息协议版本独立于应用/插件/工作区版本。
 */
import { z } from "zod";
import type {
  MamepError,
  PlatformCapabilities,
  Result,
} from "@mamep2026/domain";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import type { TraceIdentity, ConnectionState } from "@mamep2026/communication";
import {
  appMessagePayloadSchema,
  batchReadSummaryPayloadSchema,
  commLogEventPayloadSchema,
  pluginContributionQueryPayloadSchema,
  pluginEventPayloadSchema,
  pluginRpcPayloadSchema,
  pluginRuntimeLoadPayloadSchema,
  pluginRuntimeUnloadPayloadSchema,
  pluginStoreDataPayloadSchema,
  requestRoutePayloadSchema,
  registerRowPayloadSchema,
  rtuConnectionProfilePayloadSchema,
  sessionBatchCancelPayloadSchema,
  sessionBatchReadPayloadSchema,
  sessionTcpConnectPayloadSchema,
  sessionWriteRowPayloadSchema,
  traceSamplePayloadSchema,
  type BatchReadRowPayload,
  type PluginContributionQueryResponse,
  type PluginRpcPayload,
  type PluginRuntimeLoadPayload,
  type PluginRuntimeUnloadPayload,
  type PluginStoreCleanupResponse,
  type PluginStoreDataPayload,
  type PluginStoreDataResponse,
  type PluginStoreInspectResponse,
  type RequestRoutePayload,
  type ReadVerifySettingsPayload,
  type RegisterRowPayload,
  type SessionTcpConnectPayload,
  type WriteOutcomePayload,
} from "./session-payloads";

/** 消息协议版本：与 appVersion / 插件 apiVersion / 工作区 schemaVersion 相互独立。 */
export const HOST_MESSAGE_PROTOCOL_VERSION = 0 as const;

/** Validate state responses before exposing host results to renderer callers. */
export function parseHostPluginResult(
  result: Result<unknown>,
): Result<HostPluginSnapshot> {
  if (!result.ok) return result;
  const parsed = hostPluginSnapshotSchema.safeParse(result.value);
  return parsed.success
    ? ok(parsed.data)
    : fail(
        createMamepError({
          code: "HOST_MESSAGE_INVALID",
          category: "validation",
          userMessageKey: "errors.pluginRuntimeNotAvailable",
          technicalMessage: "invalid host plugin snapshot",
        }),
      );
}

/** Electron IPC 频道：invoke（request/response/error）与 event 分开。 */
export const MAMEP_IPC_INVOKE_CHANNEL = "mamep:invoke";
export const MAMEP_IPC_EVENT_CHANNEL = "mamep:event";

/** request kind 白名单：主进程只处理这些 kind，其余一律拒绝。 */
export const HOST_REQUEST_KINDS = [
  "get-capabilities",
  "get-app-version",
  "copy-text-to-clipboard",
  "read-text-from-clipboard",
  "select-serial-port",
  "get-color-theme",
  "debug:get-state",
  // 自动重连 e2e：dev/e2e 探针，断开假 TCP 设备当前客户端。
  "debug:fake-tcp-drop",
  // VSCode RTU 接线：串口枚举 + 远程会话命令。
  "serial-enumerate",
  "session-connect",
  "session-disconnect",
  "session-get-state",
  "session-set-slave-address",
  "session-set-unit-id",
  // 表级 Address Adjust：host 端会话的活动表地址变换配置同步。
  "session-set-address-transform",
  "session-read-row",
  "device-transfer",
  "session-write-row",
  "session-batch-read",
  "session-batch-cancel",
  "session-update-polling-targets",
  "session-polling-start",
  "session-polling-stop",
  "session-trace-start",
  "session-trace-stop",
  // 两端 TCP 接线：TCP 会话连接（无串口句柄，profile 即参数）。
  "session-tcp-connect",
  // 通信日志 CSV 导出（PRD §8.3 P1）：把序列化好的 CSV 文本落盘/触发下载。
  "save-text-file",
  // 工作区导入（PRD §8.3 P1）：桌面端打开文件对话框并读取 UTF-8 文本返回。
  "open-text-file",
  // Electron 文件持久化：工作区文件仓储经主进程 IPC（content 传序列化 JSON 字符串）。
  "workspace-load",
  "workspace-save",
  "workspace-clear",
  // 崩溃后状态恢复：主进程将当前工作区文件轮转为备份。
  "workspace-create-backup",
  "workspace-recovery",
  // 插件存储：已安装插件清单 + 启用状态经主进程/扩展宿主持久化。
  "plugin-host-state",
  "plugin-host-reload",
  "plugin-store-load",
  "plugin-store-save",
  // 插件存储恢复：诊断并清理无法解析的已安装插件记录。
  "plugin-store-recovery",
  // 插件运行时桥：Host 插件加载/卸载/通用 RPC/贡献点查询。
  //  宿主侧返回能力错误（PLUGIN_RUNTIME_NOT_AVAILABLE），运行时语义补齐。
  "plugin-runtime-load",
  "plugin-runtime-unload",
  "plugin-rpc",
  "plugin-contribution-query",
] as const;
export type HostRequestKind = (typeof HOST_REQUEST_KINDS)[number];

/** event kind 白名单。 */
export const HOST_EVENT_KINDS = [
  "connection-state",
  "serial-ports-available",
  "color-theme-changed",
  // VSCode RTU 接线：远程会话事件推送。
  "comm-log",
  "poll-result",
  "trace-sample",
  "app-message",
  // 插件事件订阅转发：宿主 → 渲染（无宿主插件，契约就位）。
  "plugin-event",
  "plugin-host-state",
] as const;
export type HostEventKind = (typeof HOST_EVENT_KINDS)[number];

/** 串口选项（Electron enumerated：主进程 select-serial-port 转发的可序列化端口列表项）。 */
export const serialPortOptionSchema = z.object({
  portId: z.string(),
  label: z.string(),
});
export type SerialPortOption = z.infer<typeof serialPortOptionSchema>;

/** 宿主颜色主题（UI 侧映射为 antd light/dark；高对比度由宿主映射为 dark）。 */
export const colorThemeSchema = z.enum(["light", "dark"]);
export type ColorThemeKind = z.infer<typeof colorThemeSchema>;

export type HostMessageType = "request" | "response" | "event" | "error";

const protocolVersionSchema = z.literal(HOST_MESSAGE_PROTOCOL_VERSION);
const messageIdSchema = z.string().min(1);
const requestKindSchema = z.enum(HOST_REQUEST_KINDS);
const errorCategorySchema = z.enum([
  "validation",
  "capability",
  "permission",
  "connection",
  "transport",
  "timeout",
  "protocol",
  "modbus-exception",
  "cancellation",
  "persistence",
  "plugin",
  "internal",
]);
const errorSeveritySchema = z.enum(["info", "warning", "error", "fatal"]);
const connectionStateSchema = z.enum([
  "disconnected",
  "selecting-device",
  "connecting",
  "connected",
  "disconnecting",
  "reconnect-waiting",
  "reconnecting",
  "interrupted",
  "failed",
]);

/** 错误可序列化投影：跨进程传输 MamepError 的结构化字段（不含 cause/context 等本地对象）。 */
export const hostErrorPayloadSchema = z.object({
  code: z.string(),
  category: errorCategorySchema,
  severity: errorSeveritySchema,
  retryable: z.boolean(),
  userMessageKey: z.string(),
  technicalMessage: z.string(),
});
export type HostErrorPayload = z.infer<typeof hostErrorPayloadSchema>;

export function toErrorPayload(error: MamepError): HostErrorPayload {
  return {
    code: error.code,
    category: error.category,
    severity: error.severity,
    retryable: error.retryable,
    userMessageKey: error.userMessageKey,
    technicalMessage: error.technicalMessage,
  };
}

export function fromErrorPayload(payload: HostErrorPayload): MamepError {
  return createMamepError({
    code: payload.code,
    category: payload.category,
    severity: payload.severity,
    retryable: payload.retryable,
    userMessageKey: payload.userMessageKey,
    technicalMessage: payload.technicalMessage,
  });
}

/** Result<number | number[]> 可序列化投影（事件载荷用，如 poll-result；多寄存器）。 */
export const hostResultPayloadSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    value: z.union([z.number(), z.array(z.number())]),
  }),
  z.object({ ok: z.literal(false), error: hostErrorPayloadSchema }),
]);
export type HostResultPayload = z.infer<typeof hostResultPayloadSchema>;

/** 逐行通信结果载荷：必须携带完整绑定身份，不能再靠 key/address 猜归属。 */
export const pollResultEventPayloadSchema = z.object({
  key: z.string(),
  sheetId: z.string(),
  address: z.number().int().min(0).max(0xffffffff),
  route: requestRoutePayloadSchema,
  requestGeneration: z.number().int().nonnegative(),
  connectionGeneration: z.number().int().nonnegative(),
  result: hostResultPayloadSchema,
});
export type PollResultEventPayload = z.infer<
  typeof pollResultEventPayloadSchema
>;

export function toResultPayload(
  result: Result<number | number[]>,
): HostResultPayload {
  return result.ok
    ? { ok: true, value: result.value }
    : { ok: false, error: toErrorPayload(result.error) };
}

export function fromResultPayload(
  payload: HostResultPayload,
): Result<number | number[]> {
  return payload.ok ? ok(payload.value) : fail(fromErrorPayload(payload.error));
}

/** session-connect 载荷（可选 protocol = codecId，缺省 rtu）。 */
export const sessionConnectPayloadSchema = z.object({
  portId: z.string(),
  profile: rtuConnectionProfilePayloadSchema,
  slaveAddress: z.number(),
  /** 会话协议：缺省 rtu；基础表/厂商表 = codecId。 */
  protocol: z.string().optional(),
});
export type SessionConnectPayload = z.infer<typeof sessionConnectPayloadSchema>;

/** session-get-state 响应载荷。 */
export const sessionStateResponseSchema = z.object({
  connectionState: connectionStateSchema,
});
export type SessionStateResponse = z.infer<typeof sessionStateResponseSchema>;

/** session-batch-read 响应载荷：仅汇总（每行结果经 poll-result 事件流推送）。 */
export const sessionBatchReadResponseSchema = z.object({
  summary: batchReadSummaryPayloadSchema,
});
export type SessionBatchReadResponse = z.infer<
  typeof sessionBatchReadResponseSchema
>;

/**
 * save-text-file 响应载荷（PRD §8.3 P1 日志导出）。
 * saved=false 表示用户取消保存对话框（非错误，UI 提示「已取消」）；filePath 为实际落盘路径（诊断用，
 * 浏览器下载无路径返回 null）。
 */
export const saveTextFileResponseSchema = z.object({
  saved: z.boolean(),
  filePath: z.string().nullable(),
});
export type SaveTextFileResponse = z.infer<typeof saveTextFileResponseSchema>;

/**
 * open-text-file 响应载荷（PRD §8.3 P1 工作区导入）。
 * content 为 null 表示用户取消打开对话框（非错误，UI 提示「已取消」）。
 */
export const openTextFileResponseSchema = z.object({
  content: z.string().nullable(),
});
export type OpenTextFileResponse = z.infer<typeof openTextFileResponseSchema>;

/**
 * 工作区恢复元数据：经 workspace-load 响应旁路返回，
 * 供 UI 恢复提示；`source:"none"`=正常（不提示）/`"backup"`=从备份恢复/`"fresh"`=重建为空。
 */
export const workspaceRecoveryInfoSchema = z.object({
  pending: z.boolean().optional(),
  archiveId: z.string().optional(),
  preview: z
    .object({
      name: z.string(),
      sheets: z.number().int().nonnegative(),
      rows: z.number().int().nonnegative(),
      connections: z.number().int().nonnegative(),
      schemaVersion: z.number().int().nonnegative(),
    })
    .optional(),
  recovered: z.boolean(),
  source: z.enum(["none", "backup", "fresh"]),
  recoveredAt: z.number(),
  backupTimestamp: z.number().nullable(),
  errorCode: z.string().nullable(),
});
export type WorkspaceRecoveryInfoPayload = z.infer<
  typeof workspaceRecoveryInfoSchema
>;

/**
 * workspace-load 响应载荷（Electron 文件持久化）。
 * content 恒为 serializeWorkspace 序列化 JSON 字符串（无文件时主进程返回空工作区的序列化结果）；
 * recoveryInfo 为最近一次加载的恢复元数据。
 */
export const workspaceLoadResponseSchema = z.object({
  content: z.string(),
  recoveryInfo: workspaceRecoveryInfoSchema.nullable(),
});
export type WorkspaceLoadResponse = z.infer<typeof workspaceLoadResponseSchema>;

const requestBase = {
  protocolVersion: protocolVersionSchema,
  type: z.literal("request"),
  messageId: messageIdSchema,
};

export const hostRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    ...requestBase,
    kind: z.literal("get-capabilities"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("get-app-version"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("copy-text-to-clipboard"),
    payload: z.object({ text: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("read-text-from-clipboard"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("select-serial-port"),
    // 渲染进程回传串口选择结果；空串 = 用户取消（对应主进程 callback("")）。
    payload: z.object({ portId: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("get-color-theme"),
    // VSCode 端骨架：查询当前颜色主题（get-color-theme request kind）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("debug:get-state"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("debug:fake-tcp-drop"),
    // dev/e2e 探针：断开假 TCP 设备当前客户端，返回是否命中设备。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("serial-enumerate"),
    // VSCode：Extension Host 直接枚举系统串口（无浏览器授权手势约束）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-connect"),
    payload: sessionConnectPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-disconnect"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-get-state"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-set-slave-address"),
    payload: z.object({ slave: z.number() }),
  }),
  z.object({
    ...requestBase,
    // TCP Unit ID 会话内动态修改：渲染端按活动协议路由，TCP 走本 kind。
    kind: z.literal("session-set-unit-id"),
    payload: z.object({ unitId: z.number() }),
  }),
  z.object({
    ...requestBase,
    // 表级 Address Adjust：host 端会话同步活动表地址变换配置。
    kind: z.literal("session-set-address-transform"),
    payload: requestRoutePayloadSchema.shape.addressTransform.unwrap(),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("device-transfer"),
    payload: deviceTransferRequestSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-read-row"),
    payload: z.object({
      row: registerRowPayloadSchema,
      route: requestRoutePayloadSchema,
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-write-row"),
    // 写后回读：payload 可携带每表 writeVerify 配置。
    payload: sessionWriteRowPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-batch-read"),
    // 远程批任务：batchId 由渲染端生成，供 session-batch-cancel 关联取消。
    payload: sessionBatchReadPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-batch-cancel"),
    // 远程批任务取消：按 batchId 取消活动批任务（未知 id 为安全 no-op）。
    payload: sessionBatchCancelPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-update-polling-targets"),
    payload: z.object({
      rows: z.array(
        z.object({
          key: z.string(),
          sheetId: z.string(),
          address: z.number(),
          /** 覆盖的连续寄存器数：缺省/1=单寄存器。 */
          quantity: z.number().int().min(1).optional(),
          route: requestRoutePayloadSchema,
        }),
      ),
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-polling-start"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-polling-stop"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-trace-start"),
    payload: z.object({
      key: z.string(),
      address: z.number(),
      speedMs: z.number(),
      /** 覆盖的连续寄存器数：缺省/1=单寄存器。 */
      quantity: z.number().int().min(1).optional(),
      route: requestRoutePayloadSchema,
      identity: z
        .object({
          sheetId: z.string().min(1),
          rowId: z.string().min(1),
          generation: z.number().int().nonnegative(),
        })
        .optional(),
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-trace-stop"),
    payload: z.object({ key: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-tcp-connect"),
    // 两端 TCP 接线：profile 即完整连接参数（host/port/unitId/超时/重试）。
    payload: sessionTcpConnectPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("save-text-file"),
    // 通信日志 CSV 导出：渲染端序列化好的 CSV 文本 + 建议文件名；落盘由平台侧完成。
    payload: z
      .object({
        suggestedName: z.string().min(1),
        content: z.string().max(48 * 1024 * 1024),
        encoding: z.enum(["utf8", "base64"]).optional(),
        mimeType: z.string().optional(),
      })
      .refine((value) => {
        if (value.encoding !== "base64") return true;
        if (value.content.length > Math.ceil((8 * 1024 * 1024) / 3) * 4)
          return false;
        try {
          return decodeToolBytes(value.content).length <= 8 * 1024 * 1024;
        } catch {
          return false;
        }
      }, "Invalid or oversized binary file"),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("open-text-file"),
    // 工作区导入：桌面端打开文件对话框并读取 UTF-8 文本；suggestedName 为可选的
    // 默认文件名/目录提示，平台侧可不采用。用户取消返回 content:null（非错误）。
    payload: z.object({
      suggestedName: z.string().optional(),
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-load"),
    // Electron 文件持久化：主进程文件仓储 load，返回序列化 JSON 字符串。
    payload: z.object({}).strict(),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-save"),
    // Electron 文件持久化：content 为 serializeWorkspace 序列化 JSON
    // 字符串；主进程先 parseWorkspace 校验再原子落盘。
    payload: z.object({ content: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-clear"),
    // Electron 文件持久化：清除主文件与备份（用户重置损坏工作区用）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-create-backup"),
    // 崩溃后状态恢复：主进程将当前工作区文件轮转为备份。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-recovery"),
    payload: z.object({ action: z.enum(["restore", "export"]) }).strict(),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-host-state"),
    payload: z.object({check: storedSheetCheckRequestSchema.optional()}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-host-reload"),
    payload: z.object({ pluginId: z.string().min(1) }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-store-load"),
    // 插件存储：返回已安装插件清单 + 启用状态（空 store 返回空数组）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-store-save"),
    // 插件存储：data 为插件存储载荷（manifest + enabled）。
    payload: z.object({ data: pluginStoreDataPayloadSchema }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-store-recovery"),
    // 插件存储恢复：inspect=只读诊断；cleanup=删除无法解析的记录。
    payload: z.object({ action: z.enum(["inspect", "cleanup"]) }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-runtime-load"),
    // 插件运行时桥： 宿主返回能力错误，运行时语义补齐。
    payload: pluginRuntimeLoadPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-runtime-unload"),
    payload: pluginRuntimeUnloadPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-rpc"),
    payload: pluginRpcPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-contribution-query"),
    payload: pluginContributionQueryPayloadSchema,
  }),
]);
export type HostRequestMessage = z.infer<typeof hostRequestSchema>;

export const hostResponseSchema = z.object({
  protocolVersion: protocolVersionSchema,
  type: z.literal("response"),
  messageId: messageIdSchema,
  kind: requestKindSchema,
  ok: z.literal(true),
  payload: z.unknown(),
});
export type HostResponseMessage = z.infer<typeof hostResponseSchema>;

export const hostErrorSchema = z.object({
  protocolVersion: protocolVersionSchema,
  type: z.literal("error"),
  messageId: messageIdSchema,
  // 错误响应由本协议实现方生成，kind 仅作诊断信息，不参与白名单分发。
  kind: z.string(),
  payload: hostErrorPayloadSchema,
});
export type HostErrorMessage = z.infer<typeof hostErrorSchema>;

export const hostEventSchema = z.discriminatedUnion("kind", [
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("plugin-host-state"),
    payload: hostPluginSnapshotSchema,
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("connection-state"),
    payload: z.object({ state: connectionStateSchema }),
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("serial-ports-available"),
    // 主进程 select-serial-port 事件转发的可用端口列表（供渲染进程下拉框展示）。
    payload: z.object({ ports: z.array(serialPortOptionSchema) }),
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("color-theme-changed"),
    // 宿主颜色主题变化（VSCode 端骨架：扩展侧读 activeColorTheme 推送；UI 映射为 antd 主题）。
    payload: z.object({ theme: colorThemeSchema }),
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("comm-log"),
    // 远程会话通信日志（bytes 以 hex 传输，Renderer 还原 Uint8Array）。
    payload: z.object({ event: commLogEventPayloadSchema }),
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("poll-result"),
    payload: pollResultEventPayloadSchema,
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("trace-sample"),
    payload: z.object({ sample: traceSamplePayloadSchema }),
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("app-message"),
    // 主机侧应用消息（如设备拔出）回灌 Renderer 的 messageStore。
    payload: z.object({ message: appMessagePayloadSchema }),
  }),
  z.object({
    protocolVersion: protocolVersionSchema,
    type: z.literal("event"),
    messageId: messageIdSchema,
    kind: z.literal("plugin-event"),
    // 插件事件订阅转发：宿主 → 渲染（无宿主插件，契约就位）。
    payload: z.object({ event: pluginEventPayloadSchema }),
  }),
]);
export type HostEventMessage = z.infer<typeof hostEventSchema>;

export type HostMessage =
  | HostRequestMessage
  | HostResponseMessage
  | HostErrorMessage
  | HostEventMessage;

export const hostMessageSchema = z.union([
  hostRequestSchema,
  hostResponseSchema,
  hostErrorSchema,
  hostEventSchema,
]);

/** 校验跨边界消息；未知 kind / 类型 / 字段一律拒绝。 */
export function parseHostMessage(input: unknown): Result<HostMessage> {
  const parsed = hostMessageSchema.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  return fail(
    createMamepError({
      code: "HOST_MESSAGE_INVALID",
      category: "internal",
      userMessageKey: "errors.hostMessageInvalid",
      technicalMessage: `invalid host message: ${parsed.error.message}`,
    }),
  );
}

/** preload 通过 contextBridge 转发给渲染进程的已解析事件。 */
export interface MamepHostEvent {
  readonly kind: HostEventKind;
  readonly payload: unknown;
}

/**
 * 开发/测试探针：主进程内部状态快照（Playwright Electron E2E 用，打包后返回禁用错误）。
 * 仅用于诊断，不进入任何 UI 状态源。
 */
export interface HostDebugState {
  readonly platform: "electron";
  readonly appVersion: string;
  readonly packaged: boolean;
  readonly windowCount: number;
  readonly connectionState: ConnectionState;
  readonly uptimeMs: number;
}

/** preload 暴露给渲染进程的白名单桥（docs/TECH_DESIGN.md §22.1：不暴露通用 ipcRenderer）。 */
export interface MamepHostApi {
  /** 渲染进程据此识别运行于 Electron。 */
  readonly platform: "electron";
  getCapabilities(): Promise<Result<PlatformCapabilities>>;
  getAppVersion(): Promise<Result<string>>;
  copyTextToClipboard(text: string): Promise<Result<void>>;
  /** 系统剪贴板无文本时返回 ok(null)。 */
  readTextFromClipboard(): Promise<Result<string | null>>;
  /**
   * 回传串口选择结果给主进程（Electron enumerated）：portId 空串 = 用户取消
   * （对应主进程 select-serial-port callback("")）。成功返回 ok(null)。
   */
  selectSerialPort(portId: string): Promise<Result<null>>;
  /** 订阅主进程事件；返回取消订阅函数。 */
  onEvent(listener: (event: MamepHostEvent) => void): () => void;
  /** 开发/测试探针：主进程内部状态（生产构建返回 fail）。 */
  getDebugState(): Promise<Result<HostDebugState | null>>;
  /** 打开并连接主进程 TCP 会话（session-tcp-connect；Electron TCP 走主进程）。 */
  sessionTcpConnect(payload: SessionTcpConnectPayload): Promise<Result<null>>;

  /**
   * 保存文本文件（save-text-file 通信日志 CSV 导出）：
   * 浏览器触发 Blob 下载；桌面端弹保存对话框落盘（用户取消返回 ok({ saved: false })）。
   */
  deviceTransfer?(
    request: DeviceTransferRequest,
  ): Promise<Result<DeviceTransferReply>>;
  saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>>;
  /**
   * 打开文件对话框并读取 UTF-8 文本（open-text-file 工作区导入）：
   * 桌面端弹系统打开对话框；用户取消返回 ok({ content: null })（非错误）。
   */
  openTextFile(options?: {
    suggestedName?: string;
  }): Promise<Result<OpenTextFileResponse>>;

  /**
   * 加载主进程文件仓储工作区（workspace-load）：返回
   * serializeWorkspace 序列化 JSON 字符串（无文件 = 空工作区序列化结果）。
   */
  workspaceLoad(): Promise<Result<WorkspaceLoadResponse>>;
  /**
   * 保存工作区到主进程文件仓储（workspace-save）：
   * content 为 serializeWorkspace 序列化 JSON 字符串，主进程校验后原子落盘。
   */
  workspaceSave(content: string): Promise<Result<null>>;
  /** 清除主进程文件仓储（workspace-clear）：删除主文件与备份。 */
  workspaceClear(): Promise<Result<null>>;
  /**
   * 创建主进程文件仓储备份（workspace-create-backup）：
   * 当前工作区文件轮转为 .bak（§19.1 createBackup）。
   */
  workspaceCreateBackup(): Promise<Result<null>>;
  /** Restore a confirmed backup or export the preserved source. No paths are accepted. */
  workspaceRecovery?(
    action: "restore" | "export",
  ): Promise<Result<WorkspaceLoadResponse>>;

  /**
   * 加载插件存储（plugin-store-load）：返回已安装插件清单 + 启用状态。
   * 无数据时返回空数组（非错误）。
   */
  pluginStoreLoad(): Promise<Result<PluginStoreDataResponse>>;
  /**
   * 保存插件存储（plugin-store-save）：data 为插件存储载荷。
   * 主进程/扩展宿主持久化后返回。
   */
  pluginStoreSave(data: PluginStoreDataPayload): Promise<Result<null>>;
  /**
   * 诊断持久化中无法解析的已安装插件记录（plugin-store-recovery / inspect）。
   * 宿主未实现恢复能力时返回能力错误。
   */
  pluginStoreInspect(): Promise<Result<PluginStoreInspectResponse>>;
  /**
   * 删除无法解析的已安装插件记录并保留其余记录（plugin-store-recovery / cleanup）。
   * 宿主未实现恢复能力时返回能力错误。
   */
  pluginStoreCleanup(): Promise<Result<PluginStoreCleanupResponse>>;
  /** Optional for older bridges; missing support must not advertise host contributions. */
  hostPluginState?(check?: StoredSheetCheckRequest): Promise<Result<HostPluginSnapshot>>;
  reloadHostPlugin?(pluginId: string): Promise<Result<HostPluginSnapshot>>;

  /**
   * 插件运行时桥：
   * - plugin-runtime-load / plugin-runtime-unload：请求宿主加载/卸载 Host 插件实例；
   * - plugin-rpc：渲染 ↔ 宿主通用插件调用桥（method/args 由插件自定）；
   * - plugin-contribution-query：查询宿主侧已装配贡献点。
   * 宿主侧均在本桥返回 PLUGIN_RUNTIME_NOT_AVAILABLE 能力错误，不执行第三方代码。
   */
  pluginRuntimeLoad(payload: PluginRuntimeLoadPayload): Promise<Result<null>>;
  pluginRuntimeUnload(
    payload: PluginRuntimeUnloadPayload,
  ): Promise<Result<null>>;
  pluginRpc(payload: PluginRpcPayload): Promise<Result<unknown>>;
  pluginContributionQuery(payload?: {
    pointId?: string;
  }): Promise<Result<PluginContributionQueryResponse>>;

  // ---- 远程会话 RPC（两端 TCP 接线：Electron TCP 会话在主进程，Renderer 远程代理）----

  sessionDisconnect(): Promise<Result<null>>;
  /** 查询会话状态快照（session-get-state）。 */
  sessionGetState(): Promise<Result<SessionStateResponse>>;
  /** TCP Unit ID 会话内动态修改（session-set-unit-id）：对后续请求生效。 */
  sessionSetUnitId(unitId: number): Promise<Result<null>>;
  /** 表级 Address Adjust（session-set-address-transform）：host 端会话同步活动表地址变换配置。 */
  sessionSetAddressTransform(
    config: AddressTransformConfig | null,
  ): Promise<Result<null>>;
  /** 单行读（session-read-row）：经主进程统一调度器 FC03（多寄存器行返回 values[]）。 */
  sessionReadRow(
    row: RegisterRowPayload,
    route: RequestRoutePayload,
  ): Promise<Result<number | number[]>>;
  /** 单行写（session-write-row）：经主进程统一调度器 FC0x10；writeVerify 为每表写后回读配置。 */
  sessionWriteRow(
    row: RegisterRowPayload,
    writeVerify?: ReadVerifySettingsPayload,
    route?: RequestRoutePayload,
  ): Promise<Result<WriteOutcomePayload>>;
  /** 全表读取（session-batch-read）：单次往返返回汇总 + 每行结果。 */
  sessionBatchRead(
    batchId: string,
    rows: BatchReadRowPayload[],
    route: RequestRoutePayload,
  ): Promise<Result<SessionBatchReadResponse>>;
  /** 取消远程批任务（session-batch-cancel）：未知 batchId 为安全 no-op。 */
  sessionBatchCancel(batchId: string): Promise<Result<null>>;
  sessionUpdatePollingTargets(
    rows: Array<{
      key: string;
      address: number;
      quantity?: number;
      route: RequestRoutePayload;
    }>,
  ): Promise<Result<null>>;
  sessionPollingStart(): Promise<Result<null>>;
  sessionPollingStop(): Promise<Result<null>>;
  sessionTraceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity?: number,
    route?: RequestRoutePayload,
    identity?: TraceIdentity,
  ): Promise<Result<null>>;
  sessionTraceStop(key: string): Promise<Result<null>>;
}

/** VSCode 端 dev 探针快照（打包构建返回禁用错误；仅诊断用，不进 UI 状态源）。 */
export interface VscodeHostDebugState {
  readonly platform: "vscode";
  readonly appVersion: string;
  readonly colorTheme: ColorThemeKind;
  readonly capabilities: PlatformCapabilities;
  /** 会话通信统计（dev/e2e 探针）：comm-log request/response 帧计数。 */
  readonly sessionStats: {
    readonly requestFrames: number;
    readonly responseFrames: number;
  };
}

/**
 * VSCode Webview 侧白名单桥（vscode-bridge 暴露 window.mamepHost，docs/TECH_DESIGN.md §6.3）。
 * 独立于 MamepHostApi 声明（platform 判别值不同），与 MamepHostApi 组成可窄化的判别联合
 * （window.mamepHost: MamepHostApi | VscodeHostApi，App.tsx 按 platform 分支装配）。
 * selectSerialPort 仍保留契约，但扩展宿主该入口返回 capability 错误（能力矩阵如实声明）。
 */
export interface VscodeHostApi extends Omit<
  MamepHostApi,
  "platform" | "getDebugState"
> {
  readonly platform: "vscode";
  workspaceLoad(): Promise<Result<WorkspaceLoadResponse>>;
  /** 查询当前颜色主题（get-color-theme request kind）。 */
  getColorTheme(): Promise<Result<ColorThemeKind>>;
  /** 开发/测试探针：扩展宿主内部状态（生产构建返回 fail）。 */
  getDebugState(): Promise<Result<VscodeHostDebugState | null>>;

  // ---- VSCode RTU 接线：远程会话 RPC（HostMessage v0）----

  /** 枚举系统串口（serial-enumerate；VSCode 无浏览器授权手势约束，直接返回列表）。 */
  enumerateSerialPorts(): Promise<Result<SerialPortOption[]>>;
  /** 打开并连接远程 RTU 会话（session-connect；portId 为 serial-enumerate 返回的端口）。 */
  sessionConnect(payload: SessionConnectPayload): Promise<Result<null>>;
  sessionDisconnect(): Promise<Result<null>>;
  /** 查询会话状态快照（session-get-state）。 */
  sessionGetState(): Promise<Result<SessionStateResponse>>;
  sessionSetSlaveAddress(slave: number): Promise<Result<null>>;
  /** TCP Unit ID 会话内动态修改（session-set-unit-id）：对后续请求生效。 */
  sessionSetUnitId(unitId: number): Promise<Result<null>>;
  /** 表级 Address Adjust（session-set-address-transform）：host 端会话同步活动表地址变换配置。 */
  sessionSetAddressTransform(
    config: AddressTransformConfig | null,
  ): Promise<Result<null>>;
  /** 加载插件存储（plugin-store-load）：返回已安装插件 + 启用状态。 */
  pluginStoreLoad(): Promise<Result<PluginStoreDataResponse>>;
  /** 保存插件存储（plugin-store-save）：持久化已安装插件清单。 */
  pluginStoreSave(data: PluginStoreDataPayload): Promise<Result<null>>;
  /** Optional for older bridges; missing support must not advertise host contributions. */
  hostPluginState?(check?: StoredSheetCheckRequest): Promise<Result<HostPluginSnapshot>>;
  reloadHostPlugin?(pluginId: string): Promise<Result<HostPluginSnapshot>>;
  /** 单行读（session-read-row）：经 Extension Host 统一调度器 FC03（多寄存器行返回 values[]）。 */
  sessionReadRow(
    row: RegisterRowPayload,
    route: RequestRoutePayload,
  ): Promise<Result<number | number[]>>;
  /** 单行写（session-write-row）：经 Extension Host 统一调度器 FC0x10；writeVerify 为每表写后回读配置。 */
  sessionWriteRow(
    row: RegisterRowPayload,
    writeVerify?: ReadVerifySettingsPayload,
    route?: RequestRoutePayload,
  ): Promise<Result<WriteOutcomePayload>>;
  /** 全表读取（session-batch-read）：单次往返返回汇总 + 每行结果。 */
  sessionBatchRead(
    batchId: string,
    rows: BatchReadRowPayload[],
    route: RequestRoutePayload,
  ): Promise<Result<SessionBatchReadResponse>>;
  /** 取消远程批任务（session-batch-cancel）：未知 batchId 为安全 no-op。 */
  sessionBatchCancel(batchId: string): Promise<Result<null>>;
  sessionUpdatePollingTargets(
    rows: Array<{
      key: string;
      address: number;
      quantity?: number;
      route: RequestRoutePayload;
    }>,
  ): Promise<Result<null>>;
  sessionPollingStart(): Promise<Result<null>>;
  sessionPollingStop(): Promise<Result<null>>;
  sessionTraceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity?: number,
    route?: RequestRoutePayload,
    identity?: TraceIdentity,
  ): Promise<Result<null>>;
  sessionTraceStop(key: string): Promise<Result<null>>;
  /** 打开并连接远程 TCP 会话（session-tcp-connect；profile 即连接参数，无串口句柄）。 */
  sessionTcpConnect(payload: SessionTcpConnectPayload): Promise<Result<null>>;
}

/**
 * Electron 能力矩阵（扩展 TCP 接线文件持久化）：
 * 串口经 Web Serial API（Renderer navigator.serial，serialPorts:"enumerated" 下拉选择）；
 * Modbus TCP 已接线——会话承载在主进程（Node TCP Adapter + TcpSessionHost），
 * Renderer 经 HostMessage v0 远程代理（modbusTcp:true）；文件持久化经主进程——
 * 主进程应用数据目录版本化 JSON，Renderer 经 workspace-load/save/clear 薄桥（filesystem:"full"）。
 */
export const electronCapabilities: PlatformCapabilities = Object.freeze({
  modbusRtu: true,
  modbusTcp: true,
  serialPorts: "enumerated",
  // 文件持久化：主进程应用数据目录版本化 JSON（filesystem: "full"）。
  filesystem: "full",
  clipboard: true,
  nodePlugins: false,
  webPlugins: true,
  logExport: "save-dialog",
  workspaceImport: "file",
  workspaceExport: "save-dialog",
  // 插件安装入口：主进程 userData plugins.json 持久化，manifest 经 open-text-file 对话框读取。
  pluginInstall: "file",
  // 可执行插件：Web Worker 隔离执行在 Renderer 可用 → executablePlugins: true。
  // 主进程装配宿主侧插件执行面（HostPluginRuntime）——
  // 从 plugins.json 加载「已启用 + same-process」插件，插件 codec/addressTransform 真正生效
  // → hostPlugins: true。
  executablePlugins: true,
  hostPlugins: true,
  // 通信会话在 Main；Renderer 页面生命周期不驱动远程轮询暂停/恢复。
  backgroundLifecycle: false,
  keepAwake: false,
  hardwareBack: false,
  // 协议扩展/表类型：仅列**核心**能力（基础表 codec）；插件贡献（厂商协议 / 自定义
  // 功能码等，用户手动安装）由 Renderer 侧 Host 读取注册表后经 deriveCapabilities 叠加。
  protocolExtensions: [
    "modbus-basic-tables:coil",
    "modbus-basic-tables:discrete-input",
    "modbus-basic-tables:input-register",
  ],
  tableTypes: ["holding-register", "coil", "discrete-input", "input-register"],
});

/**
 * VSCode 端能力矩阵（TCP 接线后）：RTU 经 Extension Host Node Serial Adapter 打通
 * （modbusRtu:true、serialPorts:"enumerated"），Modbus TCP 经 Extension Host Node TCP Adapter
 * TCP is supported. Workspace files use host-selected paths; generic filesystem access remains unavailable.
 */
export const vscodeCapabilities: PlatformCapabilities = Object.freeze({
  modbusRtu: true,
  modbusTcp: true,
  serialPorts: "enumerated",
  filesystem: "unsupported",
  clipboard: true,
  nodePlugins: false,
  webPlugins: true,
  logExport: "save-dialog",
  workspaceImport: "file",
  workspaceExport: "save-dialog",
  // 插件安装入口：Extension Host globalState 持久化，manifest 经 open-text-file 对话框读取。
  pluginInstall: "file",
  // 可执行插件：Web Worker 隔离执行在 Webview 可用 → executablePlugins: true。
  // Extension Host 装配宿主侧插件执行面（HostPluginRuntime）——
  // 从 globalState 加载「已启用 + same-process」插件，插件 codec/addressTransform 真正生效
  // → hostPlugins: true。
  executablePlugins: true,
  hostPlugins: true,
  // 通信会话在 Extension Host；Webview 页面生命周期不驱动远程轮询暂停/恢复。
  backgroundLifecycle: false,
  keepAwake: false,
  hardwareBack: false,
  // 协议扩展/表类型：仅列**核心**能力（基础表 codec）；插件贡献由 Renderer 侧 Host
  // 读取注册表后经 deriveCapabilities 叠加，宿主侧 codec 由 HostPluginRuntime 按插件存储注册。
  protocolExtensions: [
    "modbus-basic-tables:coil",
    "modbus-basic-tables:discrete-input",
    "modbus-basic-tables:input-register",
  ],
  tableTypes: ["holding-register", "coil", "discrete-input", "input-register"],
});
