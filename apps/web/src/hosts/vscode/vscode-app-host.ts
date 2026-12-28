/**
 * Forward RTU and TCP commands to the Extension Host using versioned requests.
 * Workspace persistence, clipboard and theme access use the controlled VSCode bridge.
 */
import type { AddressTransformConfig } from "@mamep2026/domain";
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
  BatchReadSummary,
  CommunicationLogEvent,
  CommunicationSession,
  ConnectionState,
  WriteOutcome,
} from "@mamep2026/communication";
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
import { createMamepError, defaultConfig, fail, ok } from "@mamep2026/domain";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import type { ApplicationMessage } from "@mamep2026/logging";
import {
  createBatchId,
  toReadVerifySettingsPayload,
  toRegisterRowPayload,
  toRtuConnectionProfilePayload,
  toTcpConnectionProfilePayload,
  type OpenTextFileOptions,
  type OpenTextFileResponse,
  type PluginContributionQueryResponse,
  type PluginRpcPayload,
  type PluginRuntimeLoadPayload,
  type PluginRuntimeUnloadPayload,
  type SaveTextFileResponse,
  type SerialDeviceHandle,
  type SerialPortOption,
} from "@mamep2026/platform-api";
import type {
  PluginExecutionMode,
  PluginManifest,
  PluginStorePort,
  PluginHostSyncRegistries,
} from "@mamep2026/plugin-api/host";
import { type CssVarSource } from "@mamep2026/ui-theme";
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
import { portLabelOf, VscodeHostEnvironment } from "./host-environment";

/** VscodeAppHost 可注入依赖（测试用；生产走默认装配）。 */
export interface VscodeAppHostOptions {
  /** Host workspace repository; tests may inject an in-memory implementation. */
  repository?: WorkspaceRepositoryPort | undefined;
  /** 插件存储（默认 BridgePluginStore 经 vscode-bridge；测试注入内存仓储）。 */
  pluginStore?: PluginStorePort | undefined;
  /** 同步贡献注册面：透传 inner，供插件 activate 经 ctx.registries 注册。 */
  syncRegistries?: PluginHostSyncRegistries | undefined;
  /** 地址变换解析：透传 inner（本地只读会话不用于通信）。 */
  resolveAddressTransform?: (transformId: string) => AddressTransform | null;
  /** 当前激活的数据类型解析器：透传 inner（表格服务的类型校验与写入解析）。 */
  getDataTypeResolver?: (() => DataTypeResolver) | undefined;
  /**
   * 主题 CSS 变量读取源（默认 getComputedStyle(document.documentElement) 惰性委托；
   * 测试注入 fake，避免 node 环境触碰 DOM）。
   */
  cssVarSource?: CssVarSource | undefined;
  /**
   * 帧调度（默认 requestAnimationFrame，测试注入同步执行）。用于主题事件后延迟重读
   * CSS 变量：生产 Webview 中 color-theme-changed 可能先于变量更新到达。
   */
  scheduleFrame?: (cb: () => void) => void;
}

export class VscodeAppHost
  extends VscodeHostEnvironment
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
  // ---- 串口（enumerated 下拉路径：serial-enumerate 枚举 + 本地选择句柄）----

  supportsWebSerial(): boolean {
    // VSCode Webview 无 navigator.serial；串口选择走 enumerated 下拉路径。
    return false;
  }

  async enumerateSerialPorts(): Promise<Result<SerialPortOption[]>> {
    const result = await this.bridge.enumerateSerialPorts();
    if (result.ok) {
      this.lastEnumeratedPorts = result.value;
    }
    return result;
  }

  async selectSerialPort(portId?: string | null): Promise<Result<SerialDeviceHandle | null>> {
    // VSCode：选择结果本地暂存，实际打开在 session-connect（Extension Host openSerialTransport）。
    if (portId === null || portId === undefined || portId === "") {
      return ok(null);
    }
    return ok({
      id: portId,
      label: portLabelOf(this.lastEnumeratedPorts, portId),
    });
  }

  connect(
    profile: RtuConnectionProfile,
    handle: SerialDeviceHandle | null,
    options?: { protocol?: string },
  ): Promise<Result<void>> {
    if (handle === null) {
      return Promise.resolve(
        fail(
          createMamepError({
            code: "SERIAL_DEVICE_NOT_SELECTED",
            category: "validation",
            userMessageKey: "errors.selectDeviceFirst",
            technicalMessage: "no serial device selected",
          }),
        ),
      );
    }
    return this.bridge
      .sessionConnect({
        portId: handle.id,
        profile: toRtuConnectionProfilePayload(profile),
        slaveAddress: this.currentSlaveAddress,
        //codec 协议（基础表/厂商 codec）透传 Extension Host；缺省 rtu。
        ...(options?.protocol !== undefined && options.protocol !== "rtu"
          ? { protocol: options.protocol }
          : {}),
      })
      .then((result) => {
        if (!result.ok) return result;
        this.currentProfile = profile;
        this.portLabel = handle.label;
        this.connectionState = "connected";
        return ok(undefined);
      });
  }

  /** TCP 连接（session-tcp-connect）：profile 即连接参数，无串口句柄。 */
  connectTcp(profile: TcpConnectionProfile): Promise<Result<void>> {
    return this.bridge
      .sessionTcpConnect({ profile: toTcpConnectionProfilePayload(profile) })
      .then((result) => {
        if (!result.ok) return result;
        this.currentProfile = profile;
        this.portLabel = `${profile.host}:${profile.port}`;
        this.connectionState = "connected";
        return ok(undefined);
      });
  }

  disconnect(): Promise<Result<void>> {
    return this.bridge.sessionDisconnect().then((result) => {
      if (!result.ok) return result;
      this.connectionState = "disconnected";
      return ok(undefined);
    });
  }

  /**
   * 释放全部资源（StrictMode 重复挂载 / Webview 卸载清理）：退订桥事件、清空本地订阅
   * 集合、断开会话并 dispose inner，确保一次读取在 Comm Log 中只记录一次收发、从站只
   * 收到一次」的重复投递根因。
   */
  async dispose(): Promise<void> {
    this.disposeBridgeEvents();
    this.connectionListeners.clear();
    this.commLogListeners.clear();
    this.messageListeners.clear();
    this.pollResultListeners.clear();
    this.traceListeners.clear();
    await this.inner.dispose();
    this.connectionState = "disconnected";
    this.currentProfile = null;
  }

  getConnectionState(): ConnectionState {
    return this.connectionState;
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

  /** 当前会话：VSCode 会话在 Extension Host，无本地会话 → null。 */
  async deviceTransfer(input: DeviceTransferRequest): Promise<Result<DeviceTransferReply>> {
    const request = deviceTransferRequestSchema.parse(input);
    if (request.action !== "close" && !this.pluginRegistry.canUseDeviceTool(request.pluginId))
      return fail(pluginPermissionDenied("Device tool access is not authorized."));
    const result = await this.bridge.deviceTransfer?.(request);
    if (result === undefined)
      return fail(pluginPermissionDenied("Device transfer is unavailable."));
    return result.ok ? ok(deviceTransferReplySchema.parse(result.value)) : result;
  }

  getSession(): CommunicationSession | null {
    return null;
  }

  getCommProperties(): CommProperties {
    const profile = this.currentProfile;
    if (profile !== null && profile.protocol === "tcp") {
      // TCP 摘要：RTU 专属字段置默认；BottomPanel 按 protocol 渲染 TCP 字段。
      return {
        protocol: "tcp",
        portLabel: this.portLabel,
        unitId: profile.unitId,
        baudRate: 0,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "off",
        timeoutMs: profile.requestTimeoutMs,
        retryCount: profile.retryCount,
        connectionState: this.connectionState,
      };
    }
    const rtu = profile as RtuConnectionProfile | null;
    return {
      protocol: "rtu",
      portLabel: this.portLabel,
      unitId: null,
      baudRate: rtu?.baudRate ?? 9600,
      dataBits: rtu?.dataBits ?? 8,
      stopBits: rtu?.stopBits ?? 1,
      parity: rtu?.parity ?? "none",
      flowControl: rtu?.flowControl ?? "off",
      timeoutMs: rtu?.requestTimeoutMs ?? defaultConfig.rtu.requestTimeoutMs,
      retryCount: rtu?.retryCount ?? defaultConfig.rtu.retryCount,
      connectionState: this.connectionState,
    };
  }

  /**
   * 从站地址 / TCP Unit ID 会话内动态修改（已知限制打通）：
   * 渲染端按活动协议路由——RTU 走 session-set-slave-address，TCP 走 session-set-unit-id。
   */
  setSlaveAddress(slave: number): void {
    this.currentSlaveAddress = slave;
    if (this.currentProfile?.protocol === "tcp") {
      void this.bridge.sessionSetUnitId(slave);
    } else {
      void this.bridge.sessionSetSlaveAddress(slave);
    }
  }

  private fallbackRoute(): RequestRoute {
    return {
      unitAddress: this.currentSlaveAddress,
      protocol: this.currentProfile?.protocol === "tcp" ? "tcp" : "rtu",
    };
  }

  /** 更新活动表地址变换配置：VSCode 会话在 Extension Host，经 session-set-address-transform RPC。 */
  setAddressTransform(config: AddressTransformConfig | null): void {
    void this.bridge.sessionSetAddressTransform(config);
  }

  // ---- 寄存器读写 / 轮询 / Trace（远程会话 RPC）----

  readRow(row: RegisterRow, route?: RequestRoute): Promise<Result<number | number[]>> {
    return this.bridge.sessionReadRow(toRegisterRowPayload(row), route ?? this.fallbackRoute());
  }

  writeRow(
    row: RegisterRow,
    options?: { writeVerify?: ReadVerifySettings },
    route?: RequestRoute,
  ): Promise<Result<WriteOutcome>> {
    return this.bridge.sessionWriteRow(
      toRegisterRowPayload(row),
      options?.writeVerify !== undefined
        ? toReadVerifySettingsPayload(options.writeVerify)
        : undefined,
      route ?? this.fallbackRoute(),
    );
  }

  async revokeDeviceRows(ids: string[]): Promise<Result<null>> {
    return this.bridge.sessionRevokeRows(ids);
  }

  readAllRows(rows: BatchReadRow[], route?: RequestRoute): BatchReadHandle {
    // 远程代理：batchId 由渲染端生成，取消经 session-batch-cancel RPC 关联宿主批任务。
    const batchId = createBatchId();
    // 单次往返：行结果经 poll-result 事件流推送，响应只带汇总。
    let resolvePromise: (result: Result<BatchReadSummary>) => void = () => {};
    const promise = new Promise<Result<BatchReadSummary>>((resolve) => {
      resolvePromise = resolve;
    });
    void this.bridge
      .sessionBatchRead(batchId, rows, route ?? this.fallbackRoute())
      .then((result) => {
        if (result.ok) {
          resolvePromise(ok(result.value.summary));
        } else {
          resolvePromise(result);
        }
      });
    return {
      promise,
      // 远程批任务取消：经 session-batch-cancel RPC 通知宿主；幂等、异常安全。
      cancel: () => {
        void this.bridge.sessionBatchCancel(batchId);
      },
    };
  }

  updatePollingTargets(
    rows: Array<{
      key: string;
      sheetId: string;
      address: number;
      quantity?: number;
      route?: RequestRoute;
    }>,
  ): void {
    const fallback = this.fallbackRoute();
    void this.bridge.sessionUpdatePollingTargets(
      rows.map((row) => ({
        ...row,
        route: row.route ?? fallback,
      })),
    );
  }

  startPolling(): void {
    void this.bridge.sessionPollingStart();
  }

  stopPolling(): void {
    void this.bridge.sessionPollingStop();
  }

  traceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity = 1,
    route?: RequestRoute,
    identity?: TraceIdentity,
  ): void {
    void this.bridge.sessionTraceStart(
      key,
      address,
      speedMs,
      quantity,
      route ?? this.fallbackRoute(),
      identity,
    );
  }

  traceStop(key: string): void {
    void this.bridge.sessionTraceStop(key);
  }

  subscribeConnectionState(listener: (state: ConnectionState) => void): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  subscribePollResult(listener: (event: PollResultEvent) => void): () => void {
    this.pollResultListeners.add(listener);
    return () => this.pollResultListeners.delete(listener);
  }

  subscribeTraceSample(listener: (sample: TraceSampleEvent) => void): () => void {
    this.traceListeners.add(listener);
    return () => this.traceListeners.delete(listener);
  }

  subscribeCommLog(listener: (event: CommunicationLogEvent) => void): () => void {
    this.commLogListeners.add(listener);
    return () => this.commLogListeners.delete(listener);
  }

  subscribeMessage(listener: (message: ApplicationMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  pushMessage(
    level: ApplicationMessage["level"],
    messageKey: string,
    detail?: string,
    params?: ApplicationMessage["params"],
  ): void {
    const message: ApplicationMessage = {
      timestamp: Date.now(),
      level,
      messageKey,
      detail: detail ?? null,
      ...(params && { params }),
    };
    for (const listener of this.messageListeners) listener(message);
  }

  // ---- 剪贴板（走 VSCode 桥：vscode.env.clipboard，宿主校验）----

  copyTextToClipboard(text: string): Promise<Result<void>> {
    return this.bridge.copyTextToClipboard(text);
  }

  readTextFromClipboard(): Promise<Result<string | null>> {
    return this.bridge.readTextFromClipboard();
  }

  // ---- 通信日志 CSV 导出（PRD §8.3 P1）：Extension Host 保存对话框 + workspace.fs 落盘 ----

  saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>> {
    return this.bridge.saveTextFile(options);
  }

  // ---- 工作区导入（PRD §8.3 P1）：Extension Host 打开对话框 + workspace.fs 读取 ----

  openTextFile(options?: OpenTextFileOptions): Promise<Result<OpenTextFileResponse>> {
    return this.bridge.openTextFile(options);
  }

  // ---- 插件运行时桥：Extension Host 返回能力错误，委托桥契约就位 ----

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
