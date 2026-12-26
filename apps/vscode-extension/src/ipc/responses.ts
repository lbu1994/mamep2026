import type { HostPluginSnapshot, StoredSheetCheckRequest } from "@mamep2026/plugin-api/host";
import type { VscodeWorkspaceRepository } from "../workspace-repository";
import { createMamepError, type Result } from "@mamep2026/domain";
import type { PlatformCapabilities } from "@mamep2026/domain";
import type {
  TraceIdentity,
  BatchReadHandle,
  BatchReadRow,
  ConnectionState,
  WriteOutcome,
} from "@mamep2026/communication";
import type {
  RegisterRow,
  ReadVerifySettings,
  RequestRoute,
  RtuConnectionProfile,
  TcpConnectionProfile,
} from "@mamep2026/domain";
import {
  HOST_MESSAGE_PROTOCOL_VERSION,
  toErrorPayload,
  type ColorThemeKind,
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
  type OpenTextFileOptions,
  type OpenTextFileResponse,
  type SaveTextFileResponse,
  type SerialPortOption,
} from "@mamep2026/platform-api";
import type { PluginStorePort } from "@mamep2026/plugin-api/host";
import type { HostErrorCategory } from "../ipc";

/**
 * VSCode Extension Host 侧 RTU 会话依赖面（领域导向，测试注入 fake；真实实现见 session-host.ts）。
 * ipc.ts 负责 payload ↔ 领域对象转换；本接口只暴露领域操作与领域 Result。
 */
export interface VscodeSessionLike {
  enumerateSerialPorts(): Promise<Result<SerialPortOption[]>>;
  connect(
    portId: string,
    profile: RtuConnectionProfile,
    slaveAddress: number,
    options?: { protocol?: string },
  ): Promise<Result<void>>;
  /** TCP 连接（两端 TCP 接线）：profile 即连接参数，无串口句柄。 */
  connectTcp(profile: TcpConnectionProfile): Promise<Result<void>>;
  disconnect(): Promise<Result<void>>;
  getSession?(): import("@mamep2026/communication").CommunicationSession | null;
  getConnectionState(): ConnectionState;
  setSlaveAddress(slave: number): void;
  /** TCP Unit ID 会话内动态修改（session-set-unit-id）。 */
  setUnitId(unitId: number): void;
  /** 表级 Address Adjust（session-set-address-transform）。 */
  setAddressTransform(
    config: {
      transformId: string;
      enabled: boolean;
    } | null,
  ): void;
  readRow(row: RegisterRow, route?: RequestRoute): Promise<Result<number | number[]>>;
  writeRow(
    row: RegisterRow,
    options?: { writeVerify?: ReadVerifySettings },
    route?: RequestRoute,
  ): Promise<Result<WriteOutcome>>;
  readAllRows(rows: BatchReadRow[], batchId?: string, route?: RequestRoute): BatchReadHandle;
  /** 按 batchId 取消活动批任务：未知 batchId 为安全 no-op。 */
  cancelBatch(batchId: string): void;
  updatePollingTargets(
    rows: Array<{
      key: string;
      sheetId: string;
      address: number;
      quantity?: number;
      route?: RequestRoute;
    }>,
  ): void;
  startPolling(): void;
  stopPolling(): void;
  traceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity?: number,
    route?: RequestRoute,
    identity?: TraceIdentity,
  ): void;
  traceStop(key: string): void;
  dispose(): Promise<void>;
}

/** 扩展宿主侧外部能力（extension.ts 装配真实实现，测试注入 fake）。 */
export interface IpcDeps {
  traceDisk?: import("@mamep2026/platform-node").TraceDisk;
  workspace: Pick<
    VscodeWorkspaceRepository,
    "load" | "save" | "clear" | "createBackup" | "recover"
  >;
  appVersion(): string;
  /** 当前能力矩阵（返回 vscodeCapabilities）。 */
  capabilities(): PlatformCapabilities;
  /** 当前颜色主题（VSCode ColorThemeKind 已映射为 light/dark）。 */
  colorTheme(): ColorThemeKind;
  /** 是否开发/测试运行（extensionMode Development；生产打包禁用探针）。 */
  isDev(): boolean;
  /**
   * 断开假 TCP 设备当前客户端（dev/e2e 探针自动重连）：
   * 无运行中的假设备返回 false；仅 MAMEP_FAKE_TCP=1 时装配。
   */
  dropFakeTcpClients(): boolean;
  clipboardWriteText(text: string): Promise<void>;
  clipboardReadText(): Promise<string>;
  /** RTU 会话（VSCode 接线，Extension Host 侧）。 */
  session: VscodeSessionLike;
  /**
   * 会话通信统计（dev/e2e 探针）：comm-log request/response 帧计数。
   * 用于 e2e 断言一次读取恰好一次收发；生产构建不进入 UI 状态源。
   */
  sessionStats(): { requestFrames: number; responseFrames: number };
  /**
   * 保存文本文件（save-text-file 通信日志 CSV 导出）：
   * Extension Host 弹保存对话框 + workspace.fs 落盘；用户取消返回 ok({ saved: false })。
   */
  saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>>;
  /**
   * 打开文件对话框并读取 UTF-8 文本（open-text-file 工作区导入）：
   * Extension Host 弹系统打开对话框 + workspace.fs 读取；用户取消返回 ok({ content: null })。
   */
  openTextFile(options?: OpenTextFileOptions): Promise<Result<OpenTextFileResponse>>;
  /**
   * 插件存储（plugin-store-load / plugin-store-save）：
   * Extension Host globalState 承载（应用级持久化，跨窗口共享）。
   */
  pluginStore: PluginStorePort;
  /**
   * 插件存储保存成功后触发宿主侧插件执行面同步：
   * Extension Host 重新加载「已启用 + same-process」插件，使插件贡献的同步能力
   * （codec / addressTransform）在宿主会话中生效。同步不阻塞保存响应。
   */
  onPluginStoreSaved?: (() => void | Promise<void>) | undefined;
  hostPluginState?: (check?: StoredSheetCheckRequest) => Promise<HostPluginSnapshot>;
  reloadHostPlugin?: (pluginId: string) => Promise<HostPluginSnapshot>;
}

/** 尽力从无法解析的原始消息中提取 messageId（诊断用；解析失败时为空串）。 */
export function extractMessageId(raw: unknown): string {
  if (typeof raw !== "object" || raw === null) return "";
  const id = (raw as { messageId?: unknown }).messageId;
  return typeof id === "string" && id.length > 0 ? id : "";
}

export function errorEnvelope(
  messageId: string,
  code: string,
  technicalMessage: string,
  category: HostErrorCategory = "internal",
  userMessageKey = "errors.hostMessageRejected",
): HostErrorMessage {
  return {
    protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
    type: "error",
    messageId,
    kind: "host-error",
    payload: toErrorPayload(
      createMamepError({
        code,
        category,
        userMessageKey,
        technicalMessage,
      }),
    ),
  };
}

export function okResponse(message: HostRequestMessage, payload: unknown): HostResponseMessage {
  return {
    protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
    type: "response",
    messageId: message.messageId,
    kind: message.kind,
    ok: true,
    // 序列化边界：postMessage/IPC 结构化克隆会丢弃 undefined 属性，导致 response
    // 缺 payload 字段、接收端 zod 校验失败（Result<void> 的 value 即 undefined）。
    // 统一归一为 null（z.unknown() 接受），保证 envelope 始终可序列化。
    payload: payload === undefined ? null : payload,
  };
}

/** 会话操作统一错误投影：Result 失败 → error Envelope；异常 → internal 错误。 */
export async function sessionResult<T>(
  message: HostRequestMessage,
  run: () => Promise<Result<T>> | Result<T>,
): Promise<HostResponseMessage | HostErrorMessage> {
  try {
    const result = await run();
    if (!result.ok) {
      return errorEnvelope(
        message.messageId,
        result.error.code,
        result.error.technicalMessage,
        result.error.category,
        result.error.userMessageKey,
      );
    }
    return okResponse(message, result.value);
  } catch (cause) {
    return errorEnvelope(
      message.messageId,
      "SESSION_INTERNAL_ERROR",
      cause instanceof Error ? cause.message : String(cause),
    );
  }
}

/** 无返回值会话操作：异常投影为 internal 错误。 */
export function sessionVoid(
  message: HostRequestMessage,
  run: () => void,
): HostResponseMessage | HostErrorMessage {
  try {
    run();
    return okResponse(message, null);
  } catch (cause) {
    return errorEnvelope(
      message.messageId,
      "SESSION_INTERNAL_ERROR",
      cause instanceof Error ? cause.message : String(cause),
    );
  }
}
