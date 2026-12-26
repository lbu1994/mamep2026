/**
 * VSCode 扩展宿主 RPC 处理核心（可测纯函数）。
 * 与 vscode 运行时解耦：外部能力经 IpcDeps 注入，便于单测校验/分发/拒绝路径
 * （未知 kind、非法 payload、debug 探针生产禁用等）。
 * 复用 packages/platform/platform-api 的 HostMessage v0 契约：Envelope + Zod 校验 + kind 白名单，
 * 不允许任意方法名调用；响应引用原 messageId；结构化错误投影。
 */
import {
  hostRequestSchema,
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
} from "@mamep2026/platform-api";
import { type IpcDeps, extractMessageId, errorEnvelope, okResponse } from "./ipc/responses";
import { handleConnection, handleRegisters } from "./ipc/communication";
import { handleFiles, handleWorkspace } from "./ipc/workspace";
import { handlePlugins, handleDebug } from "./ipc/plugins";
export {
  type VscodeSessionLike,
  type IpcDeps,
  extractMessageId,
  errorEnvelope,
  okResponse,
} from "./ipc/responses";

/** 错误响应 category（与 host-message.ts 的 errorCategorySchema 对齐）。 */
export type HostErrorCategory =
  | "validation"
  | "capability"
  | "permission"
  | "connection"
  | "transport"
  | "timeout"
  | "protocol"
  | "modbus-exception"
  | "cancellation"
  | "persistence"
  | "plugin"
  | "internal";

export async function handleVscodeInvoke(
  raw: unknown,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  // Zod 校验 + kind 白名单：未知 kind / 非法 payload 一律拒绝（AGENTS.md §23）。
  const parsed = hostRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return errorEnvelope(
      extractMessageId(raw),
      "HOST_MESSAGE_INVALID",
      `invalid host request: ${parsed.error.message}`,
      "validation",
    );
  }
  return handleVscodeRequest(parsed.data, deps);
}

export async function handleVscodeRequest(
  message: HostRequestMessage,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "get-capabilities":
      return okResponse(message, deps.capabilities());
    case "get-app-version":
      return okResponse(message, deps.appVersion());
    case "copy-text-to-clipboard":
      try {
        await deps.clipboardWriteText(message.payload.text);
        return okResponse(message, null);
      } catch (cause) {
        return errorEnvelope(
          message.messageId,
          "CLIPBOARD_WRITE_FAILED",
          cause instanceof Error ? cause.message : String(cause),
        );
      }
    case "read-text-from-clipboard":
      try {
        return okResponse(message, await deps.clipboardReadText());
      } catch (cause) {
        return errorEnvelope(
          message.messageId,
          "CLIPBOARD_READ_FAILED",
          cause instanceof Error ? cause.message : String(cause),
        );
      }
    case "select-serial-port":
      // VSCode 不走 Electron 的授权选择流程（串口枚举直接返回列表，选择在 session-connect 完成）。
      return errorEnvelope(
        message.messageId,
        "SERIAL_UNSUPPORTED",
        "select-serial-port is not used on the VSCode platform (use serial-enumerate + session-connect)",
        "capability",
      );
    case "get-color-theme":
      return okResponse(message, deps.colorTheme());
    // ---- RTU 会话（VSCode 接线）----
    case "serial-enumerate":
    case "session-connect":
    case "session-disconnect":
    case "session-get-state":
    case "session-set-slave-address":
    case "session-set-unit-id":
    case "session-set-address-transform":
    case "device-transfer":
      return handleConnection(message, deps);
    case "session-read-row":
    case "session-write-row":
    case "session-batch-read":
    case "session-revoke-rows":
    case "session-batch-cancel":
    case "session-update-polling-targets":
    case "session-polling-start":
    case "session-polling-stop":
    case "session-trace-start":
    case "session-trace-stop":
    case "session-tcp-connect":
      return handleRegisters(message, deps);
    case "trace-disk":
      return okResponse(
        message,
        (await deps.traceDisk?.run(message.payload)) ?? {
          version: 1,
          state: "unavailable",
          bytes: 0,
          firstSegment: 1,
        },
      );
    case "save-text-file":
    case "open-text-file":
      return handleFiles(message, deps);
    case "workspace-recovery":
    case "workspace-load":
    case "workspace-save":
    case "workspace-clear":
    case "workspace-create-backup":
      return handleWorkspace(message, deps);
    case "plugin-store-load":
    case "plugin-store-save":
    case "plugin-store-recovery":
    case "plugin-host-state":
    case "plugin-host-reload":
    case "plugin-runtime-load":
    case "plugin-runtime-unload":
    case "plugin-rpc":
    case "plugin-contribution-query":
      return handlePlugins(message, deps);
    case "debug:get-state":
    case "debug:fake-tcp-drop":
      return handleDebug(message, deps);
    default: {
      // 穷尽性守卫：新增 request kind 而未处理时，此处编译报错。
      const _exhaustive: never = message;
      return _exhaustive;
    }
  }
}
