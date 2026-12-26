import type { HostPluginSnapshot, StoredSheetCheckRequest } from "@mamep2026/plugin-api/host";
import { createMamepError, type MamepError, type Result } from "@mamep2026/domain";
import type {
  ReadVerifySettings,
  RegisterRow,
  RequestRoute,
  TcpConnectionProfile,
} from "@mamep2026/domain";
import type {
  TraceIdentity,
  BatchReadHandle,
  BatchReadRow,
  ConnectionState,
  WriteOutcome,
} from "@mamep2026/communication";
import {
  HOST_MESSAGE_PROTOCOL_VERSION,
  toErrorPayload,
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
  type OpenTextFileOptions,
  type OpenTextFileResponse,
  type SaveTextFileResponse,
} from "@mamep2026/platform-api";
import type { WorkspaceRepositoryPort } from "@mamep2026/workspace";
import type { PluginStorePort } from "@mamep2026/plugin-api/host";

/** 主进程侧 TCP 会话能力（ElectronSessionHost 实现；测试注入 fake）。 */
export interface ElectronSessionLike {
  connectTcp(profile: TcpConnectionProfile): Promise<Result<void>>;
  disconnect(): Promise<Result<void>>;
  /** TCP Unit ID 会话内动态修改（session-set-unit-id）。 */
  setUnitId(unitId: number): void;
  getSession?(): import("@mamep2026/communication").CommunicationSession | null;
  getConnectionState(): ConnectionState;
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

/** 主进程侧外部能力（Main 装配真实实现，测试注入 fake）。 */
export interface IpcDeps {
  traceDisk?: import("@mamep2026/platform-node").TraceDisk;
  appVersion(): string;
  isPackaged(): boolean;
  windowCount(): number;
  connectionState(): ConnectionState;
  uptimeMs(): number;
  clipboardWriteText(text: string): void;
  clipboardReadText(): string;
  /**
   * 解析挂起的串口选择（serial-permissions 持有 select-serial-port callback）。
   * portId 空串 = 用户取消；sender 用于归属校验；返回是否成功解析。
   */
  resolveSerialPortSelection(portId: string, sender: unknown): boolean;
  /** TCP 会话（Electron 主进程承载两端 TCP 接线）。 */
  session: ElectronSessionLike;
  /**
   * 保存文本文件（save-text-file 通信日志 CSV 导出）：
   * 主进程弹保存对话框落盘；用户取消返回 ok({ saved: false })。
   */
  saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>>;
  /**
   * 打开文件对话框并读取 UTF-8 文本（open-text-file 工作区导入）：
   * 主进程弹系统打开对话框；用户取消返回 ok({ content: null })（非错误）。
   */
  openTextFile(options?: OpenTextFileOptions): Promise<Result<OpenTextFileResponse>>;
  /**
   * 工作区文件仓储（workspace-load / workspace-save / workspace-clear）：
   * 主进程应用数据目录版本化 JSON，实现 WorkspaceRepositoryPort（原子保存 + 备份恢复）。
   */
  workspace: WorkspaceRepositoryPort;
  /**
   * 插件存储（plugin-store-load / plugin-store-save）：
   * 主进程 userData plugins.json，实现 PluginStorePort（原子保存 + 备份恢复）。
   */
  pluginStore: PluginStorePort;
  /**
   * 插件存储保存成功后触发宿主侧插件执行面同步：
   * 主进程重新加载「已启用 + same-process」插件，使插件贡献的同步能力
   * （codec / addressTransform）在主进程会话中生效。同步不阻塞保存响应。
   */
  onPluginStoreSaved?: (() => void | Promise<void>) | undefined;
  hostPluginState?: (check?: StoredSheetCheckRequest) => Promise<HostPluginSnapshot>;
  reloadHostPlugin?: (pluginId: string) => Promise<HostPluginSnapshot>;
}

/** 会话 RPC 包装：run 返回 Result 并映射为 response/error Envelope。 */
export async function sessionResult<T>(
  message: HostRequestMessage,
  run: () => Promise<Result<T>>,
): Promise<HostResponseMessage | HostErrorMessage> {
  try {
    const result = await run();
    if (result.ok) return okResponse(message, result.value);
    return errorEnvelope(
      message.messageId,
      result.error.code,
      result.error.technicalMessage,
      result.error.category,
      result.error.userMessageKey,
    );
  } catch (cause) {
    return errorEnvelope(
      message.messageId,
      "SESSION_INTERNAL_ERROR",
      cause instanceof Error ? cause.message : String(cause),
    );
  }
}

/** 会话 void 命令包装（轮询/追踪/目标更新等）。 */
export async function sessionVoid(
  message: HostRequestMessage,
  run: () => void,
): Promise<HostResponseMessage | HostErrorMessage> {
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
  category: MamepError["category"] = "internal",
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
