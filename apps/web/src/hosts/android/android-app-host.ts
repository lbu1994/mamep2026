/**
 * Android WebView Host（§4）。
 *
 * **本地混合宿主**（与 `ElectronAppHost` 同构，但全部在同进程内）：
 * - 通用能力（工作区/插件/剪贴板/消息/日志存储/`MockTransport`）委托 `BrowserAppHost`（inner）；
 * - 会话按协议路由：RTU 经 Android USB 串口宿主与 inner 会话共享调度，TCP 走本地
 *   `TcpSessionHost` + `CapacitorTcpTransport`（原生 socket 经 Capacitor 桥）。
 *
 * 为什么不像 VSCode 那样把会话下沉原生：Webview 的 `navigator.serial` 被权限策略拒绝才必须下沉，
 * Android 无此约束；会话留在 JS 才能 100% 复用 `packages/application/application` 的调度与协调器。
 *
 * 边界：**本类不直接调用 Capacitor 插件**——传输桥由 composition root 注入（`platform-android`）。
 */
import { pluginPermissionDenied } from "@mamep2026/plugin-api/host";
import {
  deviceTransferRequestSchema,
  type DeviceTransferRequest,
  type DeviceTransferReply,
} from "@mamep2026/plugin-api/host";
import type {
  AddressTransform,
  PlatformCapabilities,
  PollResultEvent,
  ReadVerifySettings,
  RegisterRow,
  RequestRoute,
  Result,
  RtuConnectionProfile,
  TcpConnectionProfile,
} from "@mamep2026/domain";
import { createMamepError, defaultConfig, fail, ok } from "@mamep2026/domain";
import type {
  TraceIdentity,
  BatchReadHandle,
  BatchReadRow,
  Clock,
  CodecRegistry,
  CommunicationLogEvent,
  CommunicationSession,
  ConnectionState,
  WriteOutcome,
} from "@mamep2026/communication";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import type { ApplicationMessage } from "@mamep2026/logging";
import type {
  OpenTextFileResponse,
  PlatformHost,
  PluginContributionQueryResponse,
  PluginRpcPayload,
  PluginRuntimeLoadPayload,
  PluginRuntimeUnloadPayload,
  SaveTextFileResponse,
  SerialDeviceHandle,
} from "@mamep2026/platform-api";
import type {
  PluginExecutionMode,
  PluginManifest,
  PluginRuntime,
  PluginStorePort,
  PluginHostSyncRegistries,
} from "@mamep2026/plugin-api/host";
import type { WorkspaceRepositoryPort } from "@mamep2026/workspace";
import type {
  ClipboardHost,
  CommProperties,
  CommunicationHost,
  FileHost,
  HostIdentity,
  LoggingHost,
  PlatformLifecycleHost,
  PluginHost,
  PollingHost,
  TraceHost,
  TraceSampleEvent,
  WorkspaceHost,
} from "@mamep2026/ui";
import {
  type AndroidFileBridge,
  applyAndroidTcpDefaults,
  type AndroidAppLifecycleBridge,
  type MamepTransportBridge,
} from "@mamep2026/platform-android";
import { AndroidHostEnvironment } from "./host-environment";

export interface AndroidAppHostOptions {
  /** SAF text-file bridge; omitted when the native file plugin is unavailable. */
  fileBridge?: AndroidFileBridge | undefined;
  /** 传输桥（生产 = `createCapacitorTransportBridge()`，由 composition root 注入；测试注入 fake）。 */
  bridge: MamepTransportBridge;
  repository: WorkspaceRepositoryPort;
  pluginStore?: PluginStorePort | undefined;
  codecRegistry?: CodecRegistry | undefined;
  /** 同步贡献注册面：透传 inner，供插件 activate 经 ctx.registries 注册。 */
  syncRegistries?: PluginHostSyncRegistries | undefined;
  resolveAddressTransform?: ((transformId: string) => AddressTransform | null) | undefined;
  /** 当前激活的数据类型解析器：透传 inner 与本地 TCP 会话（表格服务的类型校验与写入解析）。 */
  getDataTypeResolver?: (() => DataTypeResolver) | undefined;
  /** 平台宿主（默认用注入的 bridge 构造 `AndroidPlatformHost`；测试可注入）。 */
  platformHost?: PlatformHost | undefined;
  /** 时钟（默认取平台宿主时钟）。 */
  clock?: Clock | undefined;
  /** dev mock 传输（`?mockTransport=1`）；Android 正常情况下为 false。 */
  mockTransport?: boolean | undefined;
  /**
   * 应用生命周期桥（`@capacitor/app`）：硬件返回键 + 前后台状态。
   * 生产 = `createCapacitorAppLifecycleBridge()`（composition root 注入）；测试注入 fake。
   */
  appLifecycle?: AndroidAppLifecycleBridge | null | undefined;
  /**
   * 基础能力矩阵：`executablePlugins` 由装配期运行时探测决定，故由 composition root
   * 经 `resolveAndroidHostCapabilities()` 注入；缺省为静态 `androidCapabilities`
   * （fail-closed，不误报可执行插件）。
   */
  capabilities?: PlatformCapabilities | undefined;
}

/** 随应用分发插件条目（与 BrowserAppHost 同类型，供 composition root 复用）。 */
export type AndroidBundledPluginEntry = {
  pluginId: string;
  manifest: PluginManifest;
  createRuntime: () => PluginRuntime | undefined;
};

export class AndroidAppHost
  extends AndroidHostEnvironment
  implements
    HostIdentity,
    WorkspaceHost,
    CommunicationHost,
    PollingHost,
    TraceHost,
    LoggingHost,
    ClipboardHost,
    FileHost,
    PluginHost,
    PlatformLifecycleHost
{
  async connect(
    profile: RtuConnectionProfile,
    handle: SerialDeviceHandle | null,
    options?: { protocol?: string },
  ): Promise<Result<void>> {
    // RTU 本地路径：传输由 inner（BrowserAppHost）经平台宿主 openSerialTransport 打开，
    // 会话/调度复用共享 RtuSessionHost（与三端同源）。
    const result = await this.inner.connect(profile, handle, options);
    if (result.ok) this.activeProtocol = "rtu";
    return result;
  }

  async connectTcp(profile: TcpConnectionProfile): Promise<Result<void>> {
    // Android 默认连接参数：仅覆盖「仍为库默认值」的项，用户改过的值保留。
    const effective = applyAndroidTcpDefaults(profile);
    const openResult = await this.platformHost.openTcpTransport(effective);
    if (!openResult.ok) return fail(openResult.error);

    const result = await this.tcp.connect({
      profile: effective,
      transport: openResult.value,
      portLabel: `${effective.host}:${effective.port}`,
    });
    if (!result.ok) return result;

    this.tcpProfile = effective;
    this.currentTcpUnitId = effective.unitId;
    this.activeProtocol = "tcp";
    return ok(undefined);
  }

  async disconnect(): Promise<Result<void>> {
    if (this.activeProtocol === "tcp") {
      const result = await this.tcp.disconnect();
      this.activeProtocol = null;
      this.tcpConnectionState = "disconnected";
      return result;
    }
    return this.inner.disconnect();
  }

  getConnectionState(): ConnectionState {
    return this.activeProtocol === "tcp"
      ? this.tcpConnectionState
      : this.inner.getConnectionState();
  }

  getCommProperties(): CommProperties {
    if (this.activeProtocol === "tcp") {
      const profile = this.tcpProfile;
      return {
        protocol: "tcp",
        portLabel: profile === null ? null : `${profile.host}:${profile.port}`,
        unitId: profile?.unitId ?? 0,
        baudRate: 0,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "off",
        timeoutMs: profile?.requestTimeoutMs ?? defaultConfig.tcp.requestTimeoutMs,
        retryCount: profile?.retryCount ?? 1,
        connectionState: this.tcpConnectionState,
      };
    }
    const props = this.inner.getCommProperties();
    // 枚举路径的已选端口标签由本 Host 记录（inner 仅在浏览器路径自行记录）；与 ElectronAppHost 同因。
    return {
      ...props,
      protocol: "rtu",
      portLabel: this.portLabel ?? props.portLabel,
    };
  }

  setSlaveAddress(slave: number): void {
    // TCP 的「从站地址」即 Unit ID（每表独立）。
    if (this.activeProtocol === "tcp") {
      this.tcp.setUnitId(slave);
      this.currentTcpUnitId = slave;
    } else {
      this.inner.setSlaveAddress(slave);
    }
  }

  private fallbackRoute(): RequestRoute {
    if (this.activeProtocol === "tcp") {
      return { unitAddress: this.currentTcpUnitId, protocol: "tcp" };
    }
    return (
      this.inner.getSession()?.getCurrentRoute() ?? {
        unitAddress: 1,
        protocol: "rtu",
      }
    );
  }

  setAddressTransform(config: { transformId: string; enabled: boolean } | null): void {
    // TCP 无地址变换（与 TcpSessionHost 语义一致）。
    if (this.activeProtocol !== "tcp") {
      this.inner.setAddressTransform(config);
    }
  }

  subscribeConnectionState(listener: (state: ConnectionState) => void): () => void {
    this.connectionListeners.add(listener);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  async deviceTransfer(input: DeviceTransferRequest): Promise<Result<DeviceTransferReply>> {
    const request = deviceTransferRequestSchema.parse(input);
    if (request.action !== "close" && !this.pluginRegistry.canUseDeviceTool(request.pluginId))
      return fail(pluginPermissionDenied("Device tool access is not authorized."));
    const session = this.activeProtocol === "tcp" ? this.tcp.getSession() : this.inner.getSession();
    if (session === null) return fail(pluginPermissionDenied("Connect a device before reading."));
    const current = this.pluginRegistry.captureRegistration(request.pluginId);
    const authorize = () =>
      current() && this.pluginRegistry.canUseDeviceTool(request.pluginId)
        ? ok(undefined)
        : fail(pluginPermissionDenied("Device tool access was revoked."));
    return session.deviceRequest(request, authorize);
  }

  getSession(): CommunicationSession | null {
    // 与 Electron TCP 路径一致：插件通信面在 TCP 活动时不可用（不新增远程会话面）。
    return this.activeProtocol === "tcp" ? null : this.inner.getSession();
  }

  /** 预览可执行插件 entry。 */
  previewPluginEntry(
    entrySource: string,
    executionMode: PluginExecutionMode,
    signal?: AbortSignal,
  ): Promise<Result<PluginManifest>> {
    return this.inner.previewPluginEntry(entrySource, executionMode, signal);
  }

  /** 安装可执行插件：委托 inner（注册 + 持久化）。 */
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<Result<void>> {
    return this.inner.setPluginEnabled(pluginId, enabled);
  }

  installPluginEntry(
    entrySource: string,
    executionMode: PluginExecutionMode,
  ): Promise<Result<PluginManifest>> {
    return this.inner.installPluginEntry(entrySource, executionMode);
  }

  /** 清理不可用插件记录并重新加载剩余插件。 */
  cleanupUnsupportedPlugins(): Promise<Result<{ removed: number }>> {
    return this.inner.cleanupUnsupportedPlugins();
  }

  // ---- 读写（按协议路由）----
  readRow(row: RegisterRow, route?: RequestRoute): Promise<Result<number | number[]>> {
    return this.activeProtocol === "tcp"
      ? this.tcp.readRow(row, route ?? this.fallbackRoute())
      : this.inner.readRow(row, route ?? this.fallbackRoute());
  }

  writeRow(
    row: RegisterRow,
    options?: { writeVerify?: ReadVerifySettings },
    route?: RequestRoute,
  ): Promise<Result<WriteOutcome>> {
    return this.activeProtocol === "tcp"
      ? this.tcp.writeRow(row, options, route ?? this.fallbackRoute())
      : this.inner.writeRow(row, options, route ?? this.fallbackRoute());
  }

  readAllRows(rows: BatchReadRow[], route?: RequestRoute): BatchReadHandle {
    return this.activeProtocol === "tcp"
      ? this.tcp.readAllRows(rows, undefined, route ?? this.fallbackRoute())
      : this.inner.readAllRows(rows, route ?? this.fallbackRoute());
  }

  // ---- 轮询 ----
  updatePollingTargets(
    rows: Array<{
      key: string;
      sheetId: string;
      address: number;
      quantity?: number;
      route?: RequestRoute;
    }>,
  ): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.updatePollingTargets(rows);
      return;
    }
    this.inner.updatePollingTargets(rows);
  }

  startPolling(): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.startPolling();
      return;
    }
    this.inner.startPolling();
  }

  stopPolling(): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.stopPolling();
      return;
    }
    this.inner.stopPolling();
  }

  subscribePollResult(listener: (event: PollResultEvent) => void): () => void {
    this.pollResultListeners.add(listener);
    return () => {
      this.pollResultListeners.delete(listener);
    };
  }

  // ---- TM 追踪 ----
  traceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity?: number,
    route?: RequestRoute,
    identity?: TraceIdentity,
  ): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.traceStart(key, address, speedMs, quantity, route ?? this.fallbackRoute(), identity);
      return;
    }
    this.inner.traceStart(key, address, speedMs, quantity, route ?? this.fallbackRoute(), identity);
  }

  traceStop(key: string): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.traceStop(key);
      return;
    }
    this.inner.traceStop(key);
  }

  subscribeTraceSample(listener: (sample: TraceSampleEvent) => void): () => void {
    this.traceListeners.add(listener);
    return () => {
      this.traceListeners.delete(listener);
    };
  }

  // ---- 日志与消息 ----
  subscribeCommLog(listener: (event: CommunicationLogEvent) => void): () => void {
    this.commLogListeners.add(listener);
    return () => {
      this.commLogListeners.delete(listener);
    };
  }

  subscribeMessage(listener: (message: ApplicationMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  pushMessage(
    level: ApplicationMessage["level"],
    messageKey: string,
    detail?: string,
    params?: ApplicationMessage["params"],
  ): void {
    this.inner.pushMessage(level, messageKey, detail, params);
  }

  // ---- 剪贴板（WebView 处于安全上下文，复用浏览器路径）----
  copyTextToClipboard(text: string): Promise<Result<void>> {
    return this.inner.copyTextToClipboard(text);
  }

  readTextFromClipboard(): Promise<Result<string | null>> {
    return this.inner.readTextFromClipboard();
  }

  // File calls use SAF. Shared UI entries still obey the release capability flags.
  async saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>> {
    if (this.files !== null) {
      // SAF accepts binary MIME types only for Base64. Trace archives use UTF-8 records.
      const traceText = options.encoding !== "base64" && /\.(mtrace|mview)$/i.test(options.suggestedName);
      return this.files.saveTextFile(traceText ? { ...options, mimeType: "text/plain" } : options);
    }
    return fail(
      createMamepError({
        code: "LOG_EXPORT_UNSUPPORTED",
        category: "capability",
        retryable: false,
        userMessageKey: "errors.workspaceExportUnsupported",
        technicalMessage: "Android file bridge is not configured",
      }),
    );
  }

  async openTextFile(options?: { suggestedName?: string }): Promise<Result<OpenTextFileResponse>> {
    if (this.files !== null) return this.files.openTextFile(options);
    return fail(
      createMamepError({
        code: "WORKSPACE_IMPORT_UNSUPPORTED",
        category: "capability",
        retryable: false,
        userMessageKey: "errors.workspaceImportUnsupported",
        technicalMessage: "Android file bridge is not configured",
      }),
    );
  }

  // ---- 插件运行时桥（Android 无宿主侧插件执行面 → 沿用浏览器能力错误语义）----
  traceSources(files: readonly File[]) {
    return this.inner.traceSources(files);
  }
  openBinaryFile(signal: AbortSignal, droppedFile?: File) {
    return this.inner.openBinaryFile(signal, droppedFile);
  }

  pluginRuntimeLoad(payload: PluginRuntimeLoadPayload): Promise<Result<null>> {
    return this.inner.pluginRuntimeLoad(payload);
  }

  pluginRuntimeUnload(payload: PluginRuntimeUnloadPayload): Promise<Result<null>> {
    return this.inner.pluginRuntimeUnload(payload);
  }

  pluginRpc(payload: PluginRpcPayload): Promise<Result<unknown>> {
    return this.inner.pluginRpc(payload);
  }

  pluginContributionQuery(payload?: { pointId?: string }): Promise<Result<PluginContributionQueryResponse>> {
    return this.inner.pluginContributionQuery(payload);
  }

  async dispose(): Promise<void> {
    this.files?.dispose();
    this.connectionListeners.clear();
    this.commLogListeners.clear();
    this.messageListeners.clear();
    this.pollResultListeners.clear();
    this.traceListeners.clear();
    await this.tcp.dispose();
    await this.inner.dispose();
    this.activeProtocol = null;
    this.tcpProfile = null;
    this.tcpConnectionState = "disconnected";
    this.portLabel = null;
  }
}
