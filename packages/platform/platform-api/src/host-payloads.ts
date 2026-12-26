import { hostPluginSnapshotSchema, type HostPluginSnapshot } from "@mamep2026/plugin-api/host";
import { z } from "zod";
import type { MamepError, Result } from "@mamep2026/domain";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import {
  batchReadSummaryPayloadSchema,
  requestRoutePayloadSchema,
  rtuConnectionProfilePayloadSchema,
} from "./session-payloads";

/** 消息协议版本：与 appVersion / 插件 apiVersion / 工作区 schemaVersion 相互独立。 */
export const HOST_MESSAGE_PROTOCOL_VERSION = 0 as const;

/** Validate state responses before exposing host results to renderer callers. */
export function parseHostPluginResult(result: Result<unknown>): Result<HostPluginSnapshot> {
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
  "session-revoke-rows",
  "session-batch-cancel",
  "session-update-polling-targets",
  "session-polling-start",
  "session-polling-stop",
  "session-trace-start",
  "session-trace-stop",
  // 两端 TCP 接线：TCP 会话连接（无串口句柄，profile 即参数）。
  "session-tcp-connect",
  // 通信日志 CSV 导出（PRD §8.3 P1）：把序列化好的 CSV 文本落盘/触发下载。
  "trace-disk",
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

export const protocolVersionSchema = z.literal(HOST_MESSAGE_PROTOCOL_VERSION);

export const messageIdSchema = z.string().min(1);

export const requestKindSchema = z.enum(HOST_REQUEST_KINDS);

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

export const connectionStateSchema = z.enum([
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
  rowFormat: z.string().optional(),
  connectionGeneration: z.number().int().nonnegative(),
  result: hostResultPayloadSchema,
});

export type PollResultEventPayload = z.infer<typeof pollResultEventPayloadSchema>;

export function toResultPayload(result: Result<number | number[]>): HostResultPayload {
  return result.ok
    ? { ok: true, value: result.value }
    : { ok: false, error: toErrorPayload(result.error) };
}

export function fromResultPayload(payload: HostResultPayload): Result<number | number[]> {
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

export type SessionBatchReadResponse = z.infer<typeof sessionBatchReadResponseSchema>;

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
export type OpenTextFileOptions = {
  suggestedName?: string;
  format?: "csv";
};

/** Pass only the supported file picker hints across the host bridge. */
export function openTextFileHints(options?: {
  suggestedName?: string | undefined;
  format?: "csv" | undefined;
}): OpenTextFileOptions {
  return {
    ...(options?.suggestedName !== undefined ? { suggestedName: options.suggestedName } : {}),
    ...(options?.format !== undefined ? { format: options.format } : {}),
  };
}

export const openTextFileResponseSchema = z.object({
  fileName: z.string().min(1).regex(/^[^/\\:]+$/)
    .refine((name) => !name.includes("\0")).optional(),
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

export type WorkspaceRecoveryInfoPayload = z.infer<typeof workspaceRecoveryInfoSchema>;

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
