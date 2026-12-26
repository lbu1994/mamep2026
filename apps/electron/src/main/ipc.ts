/**
 * 安全 IPC 处理核心（可测纯函数）。
 * 与 electron 运行时解耦：外部能力经 IpcDeps 注入，便于单测校验/分发/拒绝路径
 * （未知 kind、非法 payload、发送者校验、debug 探针打包禁用等）。
 */
import {
  electronCapabilities,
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
  type ElectronSessionLike,
  type IpcDeps,
  extractMessageId,
  errorEnvelope,
  okResponse,
} from "./ipc/responses";

export interface HandleInvokeOptions {
  /** 消息发送者是否为主窗口渲染进程（Main 侧在调用前判断）。 */
  isSenderMainWindow: boolean;
  /** 消息发送者 webContents（串口选择会话归属校验用；缺省时归属校验自然失败）。 */
  sender?: unknown;
  deps: IpcDeps;
}

export async function handleInvoke(
  raw: unknown,
  options: HandleInvokeOptions,
): Promise<HostResponseMessage | HostErrorMessage> {
  // 仅接受主窗口渲染进程的消息（防跨窗口/未知发送者）。
  if (!options.isSenderMainWindow) {
    return errorEnvelope(
      extractMessageId(raw),
      "HOST_MESSAGE_SENDER_REJECTED",
      "message sender is not the main window",
    );
  }
  // Zod 校验 + kind 白名单：未知 kind / 非法 payload 一律拒绝。
  const parsed = hostRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return errorEnvelope(
      extractMessageId(raw),
      "HOST_MESSAGE_INVALID",
      `invalid host request: ${parsed.error.message}`,
    );
  }
  return handleRequest(parsed.data, options.deps, options.sender);
}

export async function handleRequest(
  message: HostRequestMessage,
  deps: IpcDeps,
  sender?: unknown,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "get-capabilities":
      return okResponse(message, electronCapabilities);
    case "get-app-version":
      return okResponse(message, deps.appVersion());
    case "copy-text-to-clipboard":
      deps.clipboardWriteText(message.payload.text);
      return okResponse(message, null);
    case "read-text-from-clipboard":
      return okResponse(message, deps.clipboardReadText());
    case "select-serial-port":
      // 渲染进程回传串口选择（空串 = 取消）：解析主进程挂起的 select-serial-port 请求。
      if (deps.resolveSerialPortSelection(message.payload.portId, sender)) {
        return okResponse(message, null);
      }
      return errorEnvelope(
        message.messageId,
        "SERIAL_PICKER_NOT_ACTIVE",
        "no pending serial port selection for this sender",
      );
    case "get-color-theme":
      // VSCode 端专属 kind：Electron preload 不暴露该能力，
      // 此处仅满足穷尽守卫，返回能力错误（不改变既有行为）。
      return errorEnvelope(
        message.messageId,
        "COLOR_THEME_UNSUPPORTED",
        "color theme RPC is not supported on the Electron host",
      );
    // ---- RTU 会话 kind：Electron RTU 运行在 Renderer（Web Serial），
    // 不发给主进程；此处返回能力错误并满足穷尽守卫。
    // TCP table transforms travel in each request route; this legacy setter is RTU-only.
    case "serial-enumerate":
    case "session-connect":
    case "session-set-slave-address":
    case "session-set-address-transform":
    case "session-tcp-connect":
    case "session-disconnect":
    case "session-set-unit-id":
    case "session-get-state":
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
