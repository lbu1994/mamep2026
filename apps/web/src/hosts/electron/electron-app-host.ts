/**
 * The renderer handles Web Serial. Main forwards port choices and accepts the selected ID
 * through preload. TCP sessions, clipboard access and file persistence use the host bridge.
 */
import {
  deviceTransferRequestSchema,
  deviceTransferReplySchema,
  type DeviceTransferRequest,
  type DeviceTransferReply,
} from "@mamep2026/plugin-api/host";
import { pluginPermissionDenied } from "@mamep2026/plugin-api/host";
import type {
  TraceIdentity,
  BatchReadHandle,
  BatchReadRow,
  CodecRegistry,
  CommunicationLogEvent,
  CommunicationSession,
  ConnectionState,
  WriteOutcome,
} from "@mamep2026/communication";
import { defaultConfig, fail, ok } from "@mamep2026/domain";
import type {
  PollResultEvent,
  ReadVerifySettings,
  RegisterRow,
  RequestRoute,
  Result,
  RtuConnectionProfile,
  TcpConnectionProfile,
  AddressTransform,
} from "@mamep2026/domain";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import type { ApplicationMessage } from "@mamep2026/logging";
import {
  createBatchId,
  toReadVerifySettingsPayload,
  toRegisterRowPayload,
  toTcpConnectionProfilePayload,
  type OpenTextFileOptions,
  type OpenTextFileResponse,
  type PluginContributionQueryResponse,
  type PluginRpcPayload,
  type PluginRuntimeLoadPayload,
  type PluginRuntimeUnloadPayload,
  type SaveTextFileResponse,
  type SerialDeviceHandle,
} from "@mamep2026/platform-api";
import type {
  PluginExecutionMode,
  PluginManifest,
  PluginStorePort,
  PluginHostSyncRegistries,
} from "@mamep2026/plugin-api/host";
import { type Serial } from "@mamep2026/platform-web";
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
import { ElectronHostEnvironment } from "./host-environment";

/** ElectronAppHost 可注入依赖（测试用；生产走默认装配）。 */
export interface ElectronAppHostOptions {
  /** Web Serial 对象（默认 navigator.serial；测试注入 fake）。 */
  serial?: Serial | undefined;
  /** 工作区仓储（默认主进程文件仓储 FileWorkspaceRepository；测试注入内存仓储）。 */
  repository?: WorkspaceRepositoryPort | undefined;
  /** 插件存储（默认 BridgePluginStore 经 preload 桥；测试注入内存仓储）。 */
  pluginStore?: PluginStorePort | undefined;
  /** codec 注册表：RTU 本地路径复用浏览器 AppHost，按活动表协议路由。 */
  codecRegistry?: CodecRegistry | undefined;
  /** 同步贡献注册面：透传 inner，供插件 activate 经 ctx.registries 注册。 */
  syncRegistries?: PluginHostSyncRegistries | undefined;
  /** 地址变换解析：透传 inner（RTU 本地会话按表应用）。 */
  resolveAddressTransform?: (transformId: string) => AddressTransform | null;
  /** 当前激活的数据类型解析器：透传 inner（表格服务的类型校验与写入解析）。 */
  getDataTypeResolver?: (() => DataTypeResolver) | undefined;
}

export class ElectronAppHost
  extends ElectronHostEnvironment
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
  // ---- 连接（复用浏览器 Web Serial 传输路径；串口选择为 enumerated 下拉框）----

  supportsWebSerial(): boolean {
    // 以注入/装配的 serial 为准（生产为 navigator.serial），不依赖全局 navigator 探测。
    return this.platformHost.supportsWebSerial;
  }

  async connect(
    profile: RtuConnectionProfile,
    handle: SerialDeviceHandle | null,
    options?: { protocol?: string },
  ): Promise<Result<void>> {
    const result = await this.inner.connect(profile, handle, options);
    // RTU 路径恒为 rtu（厂商 codec 协议亦走 RTU 串口传输，activeProtocol 仅 rtu/tcp 判别）。
    if (result.ok) {
      this.activeProtocol = "rtu";
      this.pluginRegistry.configureHostContributions(false);
    }
    return result;
  }

  /**
   * TCP 连接（两端 TCP 接线）：会话承载在主进程（ElectronSessionHost），
   * 本方法经 bridge.sessionTcpConnect 远程代理；连接后的读写/轮询/Trace 亦走主进程。
   */
  async connectTcp(profile: TcpConnectionProfile): Promise<Result<void>> {
    const result = await this.bridge
      .sessionTcpConnect({ profile: toTcpConnectionProfilePayload(profile) })
      .then((r) => {
        if (!r.ok) return r;
        this.tcpProfile = { ...profile };
        this.currentTcpUnitId = profile.unitId;
        this.portLabel = `${profile.host}:${profile.port}`;
        this.tcpConnectionState = "connected";
        this.activeProtocol = "tcp";
        this.pluginRegistry.configureHostContributions(true);
        return { ok: true, value: undefined } as const;
      });
    return result;
  }

  async disconnect(): Promise<Result<void>> {
    if (this.activeProtocol === "tcp") {
      const result = await this.bridge.sessionDisconnect();
      if (result.ok) {
        this.tcpConnectionState = "disconnected";
        this.activeProtocol = null;
        this.pluginRegistry.configureHostContributions(false);
        return ok(undefined);
      }
      return result;
    }
    return this.inner.disconnect();
  }

  /**
   * 释放全部资源（StrictMode 重复挂载 / 卸载清理）：退订主进程桥事件、清空本地订阅
   * 集合、取消挂起选择会话并 dispose inner，避免事件重复投递（comm-log 一条变两条）
   * 的根因。
   */
  async dispose(): Promise<void> {
    this.disposeBridgeEvents();
    this.connectionListeners.clear();
    this.commLogListeners.clear();
    this.messageListeners.clear();
    this.pollResultListeners.clear();
    this.traceListeners.clear();
    await this.cancelPendingPicker();
    await this.inner.dispose();
    this.activeProtocol = null;
    this.pluginRegistry.configureHostContributions(false);
    this.tcpProfile = null;
    this.tcpConnectionState = "disconnected";
  }

  getConnectionState(): ConnectionState {
    return this.activeProtocol === "tcp"
      ? this.tcpConnectionState
      : this.inner.getConnectionState();
  }

  /** 启动插件系统：委托 inner（加载已安装插件并装配执行面）。 */
  async startPlugins(): Promise<void> {
    await this.inner.startPlugins();
    const result = await this.bridge.hostPluginState?.();
    if (result?.ok) this.pluginRegistry.applyHostSnapshot(result.value);
    else if (result !== undefined) this.pluginRegistry.reportHostQueryError(result.error);
  }

  /** Retry host execution without changing installed content or saved consent. */
  async reloadHostPlugin(pluginId: string): Promise<Result<void>> {
    const saved = await this.inner.flushPlugins();
    if (!saved.ok) return saved;
    const result = await this.bridge.reloadHostPlugin?.(pluginId);
    if (result === undefined) return fail(pluginPermissionDenied("host plugin reload unavailable"));
    if (!result.ok) {
      this.pluginRegistry.reportHostQueryError(result.error);
      return result;
    }
    this.pluginRegistry.applyHostSnapshot(result.value);
    return ok(undefined);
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
  async setPluginEnabled(pluginId: string, enabled: boolean): Promise<Result<void>> {
    const result = await this.inner.setPluginEnabled(pluginId, enabled);
    if (!result.ok) return result;
    return this.inner.flushPlugins();
  }

  async installPluginEntry(
    entrySource: string,
    executionMode: PluginExecutionMode,
  ): Promise<Result<PluginManifest>> {
    const result = await this.inner.installPluginEntry(entrySource, executionMode);
    if (!result.ok) return result;
    const saved = await this.inner.flushPlugins();
    return saved.ok ? result : saved;
  }

  /** 等待最新插件快照落盘（安装确认后 / 卸载前）。 */
  flushPlugins(): Promise<Result<void>> {
    return this.inner.flushPlugins();
  }

  /** 清理不可用插件记录，并在重新加载后同步宿主侧执行面。 */
  async cleanupUnsupportedPlugins(): Promise<Result<{ removed: number }>> {
    const result = await this.inner.cleanupUnsupportedPlugins();
    if (!result.ok) return result;
    const state = await this.bridge.hostPluginState?.();
    if (state?.ok) this.pluginRegistry.applyHostSnapshot(state.value);
    else if (state !== undefined) this.pluginRegistry.reportHostQueryError(state.error);
    return result;
  }

  /** 当前会话：RTU 本地路径返回内部会话；TCP 在主进程 → null。 */
  async deviceTransfer(input: DeviceTransferRequest): Promise<Result<DeviceTransferReply>> {
    const request = deviceTransferRequestSchema.parse(input);
    if (request.action !== "close" && !this.pluginRegistry.canUseDeviceTool(request.pluginId))
      return fail(pluginPermissionDenied("Device tool access is not authorized."));
    if (this.activeProtocol === "tcp") {
      const result = await this.bridge.deviceTransfer?.(request);
      if (result === undefined)
        return fail(pluginPermissionDenied("Device transfer is unavailable."));
      return result.ok ? ok(deviceTransferReplySchema.parse(result.value)) : result;
    }
    return this.inner.deviceTransfer(request);
  }

  getSession(): CommunicationSession | null {
    return this.activeProtocol === "tcp" ? null : this.inner.getSession();
  }

  getCommProperties(): CommProperties {
    if (this.activeProtocol === "tcp") {
      const profile = this.tcpProfile;
      return {
        protocol: "tcp",
        portLabel: this.portLabel,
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
    // 枚举路径的已选端口标签由本 Host 记录（inner 仅在浏览器路径自行记录）。
    return {
      ...props,
      protocol: "rtu",
      portLabel: this.portLabel ?? props.portLabel,
    };
  }

  /**
   * 从站地址 / TCP Unit ID 会话内动态修改（已知限制打通）：
   * RTU 本地路径（inner）；TCP 经 session-set-unit-id 远程代理主进程。
   */
  setSlaveAddress(slave: number): void {
    if (this.activeProtocol === "tcp") {
      void this.bridge.sessionSetUnitId(slave);
      this.currentTcpUnitId = slave;
    } else {
      this.inner.setSlaveAddress(slave);
    }
  }

  private fallbackRoute(): RequestRoute {
    if (this.activeProtocol === "tcp") {
      return {
        unitAddress: this.currentTcpUnitId,
        protocol: this.tcpProfile?.codecId ?? "tcp",
        addressTransform: this.tcpAddressTransform,
      };
    }
    return (
      this.inner.getSession()?.getCurrentRoute() ?? {
        unitAddress: 1,
        protocol: "rtu",
      }
    );
  }

  /** Cache the active TCP table mapping for fallback requests; RTU remains local. */
  setAddressTransform(
    config: {
      transformId: string;
      enabled: boolean;
      parameters?: Readonly<Record<string, string | number | boolean>> | undefined;
    } | null,
  ): void {
    this.tcpAddressTransform =
      config === null
        ? null
        : {
            ...config,
            ...(config.parameters ? { parameters: { ...config.parameters } } : {}),
          };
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

  // ---- 设备请求（统一调度器）：RTU 复用浏览器路径（inner）/ TCP 走主进程远程会话 ----

  readRow(row: RegisterRow, route?: RequestRoute): Promise<Result<number | number[]>> {
    if (this.activeProtocol === "tcp") {
      return this.bridge.sessionReadRow(toRegisterRowPayload(row), route ?? this.fallbackRoute());
    }
    return this.inner.readRow(row, route ?? this.fallbackRoute());
  }

  writeRow(
    row: RegisterRow,
    options?: { writeVerify?: ReadVerifySettings },
    route?: RequestRoute,
  ): Promise<Result<WriteOutcome>> {
    if (this.activeProtocol === "tcp") {
      return this.bridge.sessionWriteRow(
        toRegisterRowPayload(row),
        options?.writeVerify !== undefined
          ? toReadVerifySettingsPayload(options.writeVerify)
          : undefined,
        route ?? this.fallbackRoute(),
      );
    }
    return this.inner.writeRow(row, options, route ?? this.fallbackRoute());
  }

  async revokeDeviceRows(ids: string[]): Promise<Result<null>> {
    if (this.activeProtocol !== "tcp") return { ok: true, value: null };
    return this.bridge.sessionRevokeRows(ids);
  }

  readAllRows(rows: BatchReadRow[], route?: RequestRoute): BatchReadHandle {
    if (this.activeProtocol === "tcp") {
      // 远程批任务：batchId 由渲染端生成，取消经 session-batch-cancel RPC 通知主进程。
      const batchId = createBatchId();
      const handle = this.bridge.sessionBatchRead(
        batchId,
        rows.map((r) => ({
          key: r.key,
          ...(r.rowFormat !== undefined && { rowFormat: r.rowFormat }),
          sheetId: r.sheetId,
          address: r.address,
          ...(r.quantity !== undefined && r.quantity > 1 ? { quantity: r.quantity } : {}),
        })),
        route ?? this.fallbackRoute(),
      );
      return {
        promise: handle.then((result) =>
          result.ok ? { ok: true as const, value: result.value.summary } : result,
        ),
        cancel: () => {
          // 幂等、异常安全：完成/未知 batchId 为 no-op，不抛错。
          void this.bridge.sessionBatchCancel(batchId);
        },
      };
    }
    return this.inner.readAllRows(rows, route ?? this.fallbackRoute());
  }

  // ---- 轮询 / Trace / 日志：RTU 复用浏览器路径（inner）/ TCP 走主进程远程会话 ----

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
      const fallback = this.fallbackRoute();
      void this.bridge.sessionUpdatePollingTargets(
        rows.map((row) => ({
          ...row,
          route: row.route ?? fallback,
        })),
      );
      return;
    }
    this.inner.updatePollingTargets(rows);
  }

  startPolling(): void {
    if (this.activeProtocol === "tcp") {
      void this.bridge.sessionPollingStart();
      return;
    }
    this.inner.startPolling();
  }

  stopPolling(): void {
    if (this.activeProtocol === "tcp") {
      void this.bridge.sessionPollingStop();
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

  traceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity = 1,
    route?: RequestRoute,
    identity?: TraceIdentity,
  ): void {
    if (this.activeProtocol === "tcp") {
      void this.bridge.sessionTraceStart(
        key,
        address,
        speedMs,
        quantity,
        route ?? this.fallbackRoute(),
        identity,
      );
      return;
    }
    this.inner.traceStart(key, address, speedMs, quantity, route ?? this.fallbackRoute(), identity);
  }

  traceStop(key: string): void {
    if (this.activeProtocol === "tcp") {
      void this.bridge.sessionTraceStop(key);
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

  // ---- 剪贴板（真实能力，经主进程 preload 桥）----

  copyTextToClipboard(text: string): Promise<Result<void>> {
    return this.bridge.copyTextToClipboard(text);
  }

  readTextFromClipboard(): Promise<Result<string | null>> {
    return this.bridge.readTextFromClipboard();
  }

  // ---- 通信日志 CSV 导出（PRD §8.3 P1）：主进程保存对话框 + fs 落盘 ----

  saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>> {
    return this.bridge.saveTextFile(options);
  }

  // ---- 工作区导入（PRD §8.3 P1）：主进程打开对话框 + fs 读取 ----

  openTextFile(options?: OpenTextFileOptions): Promise<Result<OpenTextFileResponse>> {
    return this.bridge.openTextFile(options);
  }

  // ---- 插件运行时桥：主进程返回能力错误，委托桥契约就位 ----

  get traceDisk() {
    return this.bridge.traceDisk;
  }
  traceSources(files: readonly File[]) {
    return this.inner.traceSources(files);
  }
  openBinaryFile(signal: AbortSignal, droppedFile?: File) {
    return this.inner.openBinaryFile(signal, droppedFile);
  }

  pluginRuntimeLoad(payload: PluginRuntimeLoadPayload): Promise<Result<null>> {
    return this.bridge.pluginRuntimeLoad(payload);
  }

  pluginRuntimeUnload(payload: PluginRuntimeUnloadPayload): Promise<Result<null>> {
    return this.bridge.pluginRuntimeUnload(payload);
  }

  pluginRpc(payload: PluginRpcPayload): Promise<Result<unknown>> {
    return this.bridge.pluginRpc(payload);
  }

  pluginContributionQuery(payload?: { pointId?: string }): Promise<Result<PluginContributionQueryResponse>> {
    return this.bridge.pluginContributionQuery(payload);
  }
}
