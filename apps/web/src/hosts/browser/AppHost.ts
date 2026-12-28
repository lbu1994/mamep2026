/**
 * 浏览器 Host 装配（composition root）。
 * 组装：会话生命周期、轮询/全表读取/Trace 协调器、日志与自动保存。
 */
import {
  deviceTransferRequestSchema,
  type DeviceTransferRequest,
  type DeviceTransferReply,
} from "@mamep2026/plugin-api/host";
import type {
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
  CommunicationLogEvent,
  CommunicationSession,
  ConnectionState,
  TransportPort,
  WriteOutcome,
} from "@mamep2026/communication";
import type { ApplicationMessage } from "@mamep2026/logging";
import type { SerialDeviceHandle, SerialPortOption } from "@mamep2026/platform-api";
import { pluginPermissionDenied } from "@mamep2026/plugin-api/host";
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
import { BrowserWorkspaceHost } from "./browser-workspace-host";
export { type AppHostOptions, deriveCapabilities } from "./browser-environment";

export class BrowserAppHost
  extends BrowserWorkspaceHost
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
  supportsWebSerial(): boolean {
    if (this.isMockMode) return true;
    return this.browserCompatibility.webSerial;
  }

  async enumerateSerialPorts(): Promise<Result<SerialPortOption[]>> {
    // 浏览器走系统原生 picker（browser-picker），不支持自定义枚举列表。
    return fail(
      createMamepError({
        code: "SERIAL_ENUMERATION_UNSUPPORTED",
        category: "capability",
        userMessageKey: "errors.serialEnumerationUnsupported",
        technicalMessage: "serial port enumeration is only supported on the Electron platform",
      }),
    );
  }

  async selectSerialPort(_portId?: string | null): Promise<Result<SerialDeviceHandle | null>> {
    // 浏览器端忽略 portId 参数：始终弹系统原生选择框（Web Serial 授权 picker）。
    if (this.isMockMode) return { ok: true, value: null };
    if (this.platformHost === null) {
      return {
        ok: false,
        error: {
          code: "WEB_SERIAL_UNSUPPORTED",
          category: "capability",
          severity: "error",
          retryable: false,
          userMessageKey: "errors.webSerialUnsupported",
          technicalMessage: "no platform host",
        },
      };
    }
    const result = await this.platformHost.requestSerialPort();
    if (result.ok && result.value !== null) {
      this.portLabel = result.value.label;
    }
    return result;
  }

  async connect(
    profile: RtuConnectionProfile,
    handle: SerialDeviceHandle | null,
    options?: { protocol?: string },
  ): Promise<Result<void>> {
    let transport: TransportPort;
    if (this.isMockMode) {
      // 复用持久 mock 实例（E2E 钩子指向它）。
      const mock = this.mockTransportInstance;
      if (mock === null) {
        return fail(
          createMamepError({
            code: "MOCK_TRANSPORT_MISSING",
            category: "internal",
            userMessageKey: "errors.internal",
            technicalMessage: "mock transport not initialized",
          }),
        );
      }
      await mock.close();
      transport = mock;
    } else {
      if (this.platformHost === null) {
        return fail(
          createMamepError({
            code: "WEB_SERIAL_UNSUPPORTED",
            category: "capability",
            userMessageKey: "errors.webSerialUnsupported",
            technicalMessage: "no platform host",
          }),
        );
      }
      if (handle === null) {
        return fail(
          createMamepError({
            code: "SERIAL_DEVICE_NOT_SELECTED",
            category: "validation",
            userMessageKey: "errors.selectDeviceFirst",
            technicalMessage: "no serial device selected",
          }),
        );
      }
      const openResult = await this.platformHost.openSerialTransport(handle, profile);
      if (!openResult.ok) return openResult;
      transport = openResult.value;
    }

    // The settings dialog opens a shared RTU connection. Explicit codec connections
    // remain supported for callers that need an implicit default request route.
    const protocol = options?.protocol ?? "rtu";
    const codec = this.codecRegistry?.get(protocol);
    if (protocol !== "rtu" && (!codec || codec.transport === "tcp")) {
      return fail(
        createMamepError({
          code: codec ? "REQUEST_ROUTE_PROTOCOL_MISMATCH" : "CODEC_NOT_FOUND",
          category: "capability",
          userMessageKey: "errors.requestRouteProtocolMismatch",
          technicalMessage: `RTU codec unavailable or incompatible: ${protocol}`,
        }),
      );
    }

    // 会话/协调器编排委托 RtuSessionHost（连接失败时其内部关闭传输，避免端口占用）。
    return this.rtu.connect({
      profile,
      transport,
      slaveAddress: this.currentSlaveAddress,
      portLabel: this.isMockMode ? "Mock Device" : this.portLabel,
      ...(protocol !== "rtu" ? { protocol } : {}),
      ...(this.codecRegistry !== null ? { codecRegistry: this.codecRegistry } : {}),
    });
  }

  /**
   * 浏览器不支持 Modbus TCP（PRD §7.2、能力矩阵 modbusTcp:false）：
   * UI 依能力矩阵不调用本方法；此处返回能力错误兜底。
   */
  async connectTcp(_profile: TcpConnectionProfile): Promise<Result<void>> {
    return fail(
      createMamepError({
        code: "TCP_UNSUPPORTED",
        category: "capability",
        userMessageKey: "errors.tcpUnsupported",
        technicalMessage: "Modbus TCP is not supported in the browser",
      }),
    );
  }

  async disconnect(): Promise<Result<void>> {
    return this.rtu.disconnect();
  }

  /**
   * 释放全部资源（StrictMode 重复挂载 / 页面卸载清理）：断开会话并清空所有本地订阅
   * 集合，避免旧 host 残留订阅导致事件重复投递（如 comm-log 一条变两条）。
   */
  async dispose(): Promise<void> {
    this.hostDisposed = true;
    this.pendingPluginPreview?.abort();
    this.pendingPluginPreview = null;
    this.pluginPreview = null;
    this.pluginEnableRequests.clear();
    this.pluginPersistence?.dispose();
    const pluginDisposal = this.pluginRegistry.dispose();
    const loadingDisposal = Promise.all(
      [...this.loadingPluginRuntimes.keys()].map((runtime) => this.releasePluginRuntime(runtime)),
    );
    this.loadingPluginRuntimes.clear();
    this.connectionListeners.clear();
    this.commLogListeners.clear();
    this.messageListeners.clear();
    this.saveListeners.clear();
    this.pollResultListeners.clear();
    this.traceListeners.clear();
    await this.rtu.dispose();
    await Promise.all([pluginDisposal, loadingDisposal]);
  }

  getConnectionState(): ConnectionState {
    return this.rtu.getConnectionState();
  }

  /** 当前会话：插件通信面经统一调度器访问；未连接返回 null。 */
  async deviceTransfer(input: DeviceTransferRequest): Promise<Result<DeviceTransferReply>> {
    const request = deviceTransferRequestSchema.parse(input);
    if (request.action !== "close" && !this.pluginRegistry.canUseDeviceTool(request.pluginId))
      return fail(pluginPermissionDenied("Device tool access is not authorized."));
    const session = this.rtu.getSession();
    if (session === null) return fail(pluginPermissionDenied("Connect a device before reading."));
    const current = this.pluginRegistry.captureRegistration(request.pluginId);
    const authorize = () =>
      current() && this.pluginRegistry.canUseDeviceTool(request.pluginId)
        ? ok(undefined)
        : fail(pluginPermissionDenied("Device tool access was revoked."));
    return session.deviceRequest(request, authorize);
  }

  getSession(): CommunicationSession | null {
    return this.rtu.getSession();
  }

  subscribeConnectionState(listener: (state: ConnectionState) => void): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  getCommProperties(): CommProperties {
    const profile = this.rtu.getProfile();
    return {
      protocol: "rtu",
      portLabel: this.rtu.getPortLabel(),
      unitId: null,
      baudRate: profile?.baudRate ?? 9600,
      dataBits: profile?.dataBits ?? 8,
      stopBits: profile?.stopBits ?? 1,
      parity: profile?.parity ?? "none",
      flowControl: profile?.flowControl ?? "off",
      timeoutMs: profile?.requestTimeoutMs ?? defaultConfig.rtu.requestTimeoutMs,
      retryCount: profile?.retryCount ?? defaultConfig.rtu.retryCount,
      connectionState: this.getConnectionState(),
    };
  }

  /** 更新当前会话从站地址（每表独立）：对后续所有请求（读/写/轮询/追踪）生效。 */
  setSlaveAddress(slave: number): void {
    this.currentSlaveAddress = slave;
    this.rtu.setSlaveAddress(slave);
  }

  /** 更新活动表地址变换配置：浏览器 RTU 会话在本地，直接同步。 */
  setAddressTransform(
    config: {
      transformId: string;
      enabled: boolean;
    } | null,
  ): void {
    this.rtu.setAddressTransform(config);
  }

  private fallbackRoute(): RequestRoute {
    return (
      this.rtu.getSession()?.getCurrentRoute() ?? {
        unitAddress: this.currentSlaveAddress,
        protocol: "rtu",
      }
    );
  }

  async readRow(row: RegisterRow, route?: RequestRoute): Promise<Result<number | number[]>> {
    return this.rtu.readRow(row, route ?? this.fallbackRoute());
  }

  async writeRow(
    row: RegisterRow,
    options?: { writeVerify?: ReadVerifySettings },
    route?: RequestRoute,
  ): Promise<Result<WriteOutcome>> {
    return this.rtu.writeRow(row, options, route ?? this.fallbackRoute());
  }

  readAllRows(rows: BatchReadRow[], route?: RequestRoute): BatchReadHandle {
    return this.rtu.readAllRows(rows, undefined, route ?? this.fallbackRoute());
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
    this.rtu.updatePollingTargets(rows);
  }

  startPolling(): void {
    this.rtu.startPolling();
  }

  stopPolling(): void {
    this.rtu.stopPolling();
  }

  subscribePollResult(listener: (event: PollResultEvent) => void): () => void {
    this.pollResultListeners.add(listener);
    return () => this.pollResultListeners.delete(listener);
  }

  traceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity = 1,
    route?: RequestRoute,
    identity?: TraceIdentity,
  ): void {
    this.rtu.traceStart(key, address, speedMs, quantity, route ?? this.fallbackRoute(), identity);
  }

  traceStop(key: string): void {
    this.rtu.traceStop(key);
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
    this.messageStore.append({
      timestamp: this.clock.now(),
      level,
      messageKey,
      detail: detail ?? null,
      ...(params && { params }),
    });
  }
}
