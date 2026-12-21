/**
 * Electron and VSCode validate the version, ID, kind and payload of each host message.
 * The protocol version is independent of the application, plugin and workspace versions.
 */
import { hostPluginSnapshotSchema } from "@mamep2026/plugin-api/host";
import { z } from "zod";
import type { Result } from "@mamep2026/domain";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import type { ConnectionState } from "@mamep2026/communication";
import {
  appMessagePayloadSchema,
  commLogEventPayloadSchema,
  pluginEventPayloadSchema,
  traceSamplePayloadSchema,
} from "./session-payloads";
import {
  type HostEventKind,
  serialPortOptionSchema,
  colorThemeSchema,
  protocolVersionSchema,
  messageIdSchema,
  requestKindSchema,
  connectionStateSchema,
  hostErrorPayloadSchema,
  pollResultEventPayloadSchema,
} from "./host-payloads";
import { hostRequestSchema, type HostRequestMessage } from "./host-requests";
export {
  HOST_MESSAGE_PROTOCOL_VERSION,
  parseHostPluginResult,
  MAMEP_IPC_INVOKE_CHANNEL,
  MAMEP_IPC_EVENT_CHANNEL,
  HOST_REQUEST_KINDS,
  type HostRequestKind,
  HOST_EVENT_KINDS,
  type HostEventKind,
  serialPortOptionSchema,
  type SerialPortOption,
  colorThemeSchema,
  type ColorThemeKind,
  type HostMessageType,
  hostErrorPayloadSchema,
  type HostErrorPayload,
  toErrorPayload,
  fromErrorPayload,
  hostResultPayloadSchema,
  type HostResultPayload,
  pollResultEventPayloadSchema,
  type PollResultEventPayload,
  toResultPayload,
  fromResultPayload,
  sessionConnectPayloadSchema,
  type SessionConnectPayload,
  sessionStateResponseSchema,
  type SessionStateResponse,
  sessionBatchReadResponseSchema,
  type SessionBatchReadResponse,
  saveTextFileResponseSchema,
  type SaveTextFileResponse,
  openTextFileResponseSchema,
  type OpenTextFileResponse,
  type OpenTextFileOptions,
  openTextFileHints,
  workspaceRecoveryInfoSchema,
  type WorkspaceRecoveryInfoPayload,
  workspaceLoadResponseSchema,
  type WorkspaceLoadResponse,
} from "./host-payloads";
export { hostRequestSchema, type HostRequestMessage } from "./host-requests";
export { type MamepHostApi, type VscodeHostDebugState, type VscodeHostApi } from "./host-api";
export { electronCapabilities, vscodeCapabilities } from "./host-capabilities";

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
  HostRequestMessage | HostResponseMessage | HostErrorMessage | HostEventMessage;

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
