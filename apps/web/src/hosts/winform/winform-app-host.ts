/**
 * WinForm（WebView2）Host（§4）。
 *
 * **本地混合宿主**，与 `AndroidAppHost` 同构的协议路由，但**继承 `BrowserAppHost`**：
 * - RTU：经 Web Serial（WebView2 原生选择器，P0 已验证），会话 / 调度 / 工作区 / 插件 / 剪贴板等
 *   通用能力全部沿用浏览器路径（页面即 Chromium 内核，同源）；
 * - TCP：WebView2 页面无法直连 TCP，故经宿主字节桥（`WinFormTcpPlatform` → `CapacitorTcpTransport`）
 *   打开传输，会话仍由本地 `TcpSessionHost` 承担（帧编码 / CRC / 超时在共享 JS 层）；
 * - 活动协议（rtu / tcp）由 `connect` / `connectTcp` 决定；其余会话面按活动协议路由。
 *
 * 边界：本类不触碰 WebView2 或宿主 API；桥由 composition root 注入（`@mamep2026/platform-winform`）。
 */
import type {
  RtuConnectionProfile,
  TcpConnectionProfile,
  RequestRoute,
  RegisterRow,
  ReadVerifySettings,
  PollResultEvent,
  Result,
} from "@mamep2026/domain";
import { defaultConfig, fail, ok } from "@mamep2026/domain";
import type {
  BatchReadHandle,
  BatchReadRow,
  CommunicationLogEvent,
  CommunicationSession,
  ConnectionState,
  TraceIdentity,
  WriteOutcome,
} from "@mamep2026/communication";
import { TcpSessionHost } from "@mamep2026/application";
import type { ApplicationMessage } from "@mamep2026/logging";
import type { SerialDeviceHandle } from "@mamep2026/platform-api";
import type { CommProperties, TraceSampleEvent } from "@mamep2026/ui";
import type { MamepTransportBridge } from "@mamep2026/platform-android";
import {
  WinFormTcpPlatform,
  winformCapabilities,
} from "@mamep2026/platform-winform";
import { browserClock } from "@mamep2026/platform-web";
import {
  deviceTransferRequestSchema,
  pluginPermissionDenied,
  type DeviceTransferReply,
  type DeviceTransferRequest,
} from "@mamep2026/plugin-api/host";
import { BrowserAppHost, type AppHostOptions } from "../browser/AppHost";

export interface WinFormAppHostOptions extends AppHostOptions {
  /** WebView2 字节传输桥（生产 = `createWebView2TransportBridge`；测试注入 fake）。 */
  readonly bridge: MamepTransportBridge;
}

export class WinFormAppHost extends BrowserAppHost {
  private readonly bridge: MamepTransportBridge;
  private readonly tcpPlatform: WinFormTcpPlatform;
  private readonly tcp: TcpSessionHost;

  /** 当前活动协议（rtu / tcp）。 */
  private activeProtocol: "rtu" | "tcp" | null = null;
  /** TCP 连接配置本地镜像（通信属性摘要用）。 */
  private tcpProfile: TcpConnectionProfile | null = null;
  private currentTcpUnitId = 0;
  private tcpConnectionState: ConnectionState = "disconnected";

  private readonly hostConnectionListeners = new Set<
    (state: ConnectionState) => void
  >();
  private readonly hostCommLogListeners = new Set<
    (event: CommunicationLogEvent) => void
  >();
  private readonly hostMessageListeners = new Set<
    (message: ApplicationMessage) => void
  >();
  private readonly hostPollResultListeners = new Set<
    (event: PollResultEvent) => void
  >();
  private readonly hostTraceListeners = new Set<
    (sample: TraceSampleEvent) => void
  >();

  constructor(options: WinFormAppHostOptions) {
    const { bridge, ...appOptions } = options;
    super({
      ...appOptions,
      platformName: "winform",
      pluginSession: () => this.activeProtocol === "tcp" ? this.tcp.getSession() : super.getSession(),
      capabilities: winformCapabilities,
    });
    this.bridge = bridge;
    this.tcpPlatform = new WinFormTcpPlatform(bridge);

    // TCP 会话（本地）：传输经 WebView2 字节桥打开。
    this.tcp = new TcpSessionHost({
      ...(options.codecRegistry ? { codecRegistry: options.codecRegistry } : {}),
      ...(options.resolveAddressTransform
        ? { resolveAddressTransform: options.resolveAddressTransform }
        : {}),
      ...(options.getDataTypeResolver !== undefined
        ? { getDataTypeResolver: options.getDataTypeResolver }
        : {}),
      clock: browserClock,
      events: {
        onLog: (event) => {
          for (const listener of this.hostCommLogListeners) listener(event);
        },
        onStateChange: (state) => {
          this.tcpConnectionState = state;
          for (const listener of this.hostConnectionListeners) listener(state);
        },
        onPollResult: (pollResult) => {
          for (const listener of this.hostPollResultListeners) listener(pollResult);
        },
        onTraceSample: (sample) => {
          for (const listener of this.hostTraceListeners) listener(sample);
        },
        onMessage: (message) => {
          for (const listener of this.hostMessageListeners) listener(message);
        },
      },
      openTransport: (profile) => this.tcpPlatform.openTcpTransport(profile),
    });

    this.pluginRegistry.subscribe(() => {
      if (this.activeProtocol === "tcp")
        this.tcp.getSession()?.reconcilePluginContributions();
    });

    // 基类（RTU / Web Serial 侧）事件转发到本 Host 的合并订阅集合；TCP 活动时不重复上报。
    super.subscribeConnectionState((state) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.hostConnectionListeners) listener(state);
    });
    super.subscribeCommLog((event) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.hostCommLogListeners) listener(event);
    });
    super.subscribeMessage((message) => {
      for (const listener of this.hostMessageListeners) listener(message);
    });
    super.subscribePollResult((pollResult) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.hostPollResultListeners) listener(pollResult);
    });
    super.subscribeTraceSample((sample) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.hostTraceListeners) listener(sample);
    });
  }

  // ---- 连接与协议路由 ----

  override async connect(
    profile: RtuConnectionProfile,
    handle: SerialDeviceHandle | null,
    options?: { protocol?: string },
  ): Promise<Result<void>> {
    const result = await super.connect(profile, handle, options);
    if (result.ok) this.activeProtocol = "rtu";
    return result;
  }

  override async connectTcp(profile: TcpConnectionProfile): Promise<Result<void>> {
    const openResult = await this.tcpPlatform.openTcpTransport(profile);
    if (!openResult.ok) return fail(openResult.error);

    const result = await this.tcp.connect({
      profile,
      transport: openResult.value,
      portLabel: `${profile.host}:${profile.port}`,
    });
    if (!result.ok) return result;

    this.tcpProfile = profile;
    this.currentTcpUnitId = profile.unitId;
    this.activeProtocol = "tcp";
    return ok(undefined);
  }

  override async disconnect(): Promise<Result<void>> {
    if (this.activeProtocol === "tcp") {
      const result = await this.tcp.disconnect();
      this.activeProtocol = null;
      this.tcpConnectionState = "disconnected";
      return result;
    }
    return super.disconnect();
  }

  override getConnectionState(): ConnectionState {
    return this.activeProtocol === "tcp"
      ? this.tcpConnectionState
      : super.getConnectionState();
  }

  override getCommProperties(): CommProperties {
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
        timeoutMs:
          profile?.requestTimeoutMs ?? defaultConfig.tcp.requestTimeoutMs,
        retryCount: profile?.retryCount ?? 1,
        connectionState: this.tcpConnectionState,
      };
    }
    return super.getCommProperties();
  }

  override setSlaveAddress(slave: number): void {
    // TCP 的「从站地址」即 Unit ID（每表独立）。
    if (this.activeProtocol === "tcp") {
      this.tcp.setUnitId(slave);
      this.currentTcpUnitId = slave;
    } else {
      super.setSlaveAddress(slave);
    }
  }

  private resolveRoute(): RequestRoute {
    if (this.activeProtocol === "tcp") {
      return { unitAddress: this.currentTcpUnitId, protocol: "tcp" };
    }
    return (
      super.getSession()?.getCurrentRoute() ?? {
        unitAddress: 1,
        protocol: "rtu",
      }
    );
  }

  override setAddressTransform(
    config: { transformId: string; enabled: boolean } | null,
  ): void {
    // TCP 无地址变换（与 TcpSessionHost 语义一致）。
    if (this.activeProtocol !== "tcp") {
      super.setAddressTransform(config);
    }
  }

  override subscribeConnectionState(
    listener: (state: ConnectionState) => void,
  ): () => void {
    this.hostConnectionListeners.add(listener);
    return () => {
      this.hostConnectionListeners.delete(listener);
    };
  }

  // ---- 会话面（按活动协议路由）----

  override getSession(): CommunicationSession | null {
    // 与 Electron / Android TCP 路径一致：TCP 活动时插件通信面不可用。
    return this.activeProtocol === "tcp" ? null : super.getSession();
  }

  override async deviceTransfer(
    input: DeviceTransferRequest,
  ): Promise<Result<DeviceTransferReply>> {
    if (this.activeProtocol !== "tcp") return super.deviceTransfer(input);
    const request = deviceTransferRequestSchema.parse(input);
    if (
      request.action !== "close" &&
      !this.pluginRegistry.canUseDeviceTool(request.pluginId)
    )
      return fail(
        pluginPermissionDenied("Device tool access is not authorized."),
      );
    const session = this.tcp.getSession();
    if (session === null)
      return fail(pluginPermissionDenied("Connect a device before reading."));
    const current = this.pluginRegistry.captureRegistration(request.pluginId);
    const authorize = () =>
      current() && this.pluginRegistry.canUseDeviceTool(request.pluginId)
        ? ok(undefined)
        : fail(pluginPermissionDenied("Device tool access was revoked."));
    return session.deviceRequest(request, authorize);
  }

  override readRow(
    row: RegisterRow,
    route?: RequestRoute,
  ): Promise<Result<number | number[]>> {
    return this.activeProtocol === "tcp"
      ? this.tcp.readRow(row, route ?? this.resolveRoute())
      : super.readRow(row, route ?? this.resolveRoute());
  }

  override writeRow(
    row: RegisterRow,
    options?: { writeVerify?: ReadVerifySettings },
    route?: RequestRoute,
  ): Promise<Result<WriteOutcome>> {
    return this.activeProtocol === "tcp"
      ? this.tcp.writeRow(row, options, route ?? this.resolveRoute())
      : super.writeRow(row, options, route ?? this.resolveRoute());
  }

  override readAllRows(
    rows: BatchReadRow[],
    route?: RequestRoute,
  ): BatchReadHandle {
    return this.activeProtocol === "tcp"
      ? this.tcp.readAllRows(rows, undefined, route ?? this.resolveRoute())
      : super.readAllRows(rows, route ?? this.resolveRoute());
  }

  // ---- 轮询 / 追踪 / 日志 ----

  override updatePollingTargets(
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
    super.updatePollingTargets(rows);
  }

  override startPolling(): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.startPolling();
      return;
    }
    super.startPolling();
  }

  override stopPolling(): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.stopPolling();
      return;
    }
    super.stopPolling();
  }

  override subscribePollResult(
    listener: (event: PollResultEvent) => void,
  ): () => void {
    this.hostPollResultListeners.add(listener);
    return () => {
      this.hostPollResultListeners.delete(listener);
    };
  }

  override traceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity?: number,
    route?: RequestRoute,
    identity?: TraceIdentity,
  ): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.traceStart(
        key,
        address,
        speedMs,
        quantity,
        route ?? this.resolveRoute(),
        identity,
      );
      return;
    }
    super.traceStart(
      key,
      address,
      speedMs,
      quantity,
      route ?? this.resolveRoute(),
      identity,
    );
  }

  override traceStop(key: string): void {
    if (this.activeProtocol === "tcp") {
      this.tcp.traceStop(key);
      return;
    }
    super.traceStop(key);
  }

  override subscribeTraceSample(
    listener: (sample: TraceSampleEvent) => void,
  ): () => void {
    this.hostTraceListeners.add(listener);
    return () => {
      this.hostTraceListeners.delete(listener);
    };
  }

  override subscribeCommLog(
    listener: (event: CommunicationLogEvent) => void,
  ): () => void {
    this.hostCommLogListeners.add(listener);
    return () => {
      this.hostCommLogListeners.delete(listener);
    };
  }

  override subscribeMessage(
    listener: (message: ApplicationMessage) => void,
  ): () => void {
    this.hostMessageListeners.add(listener);
    return () => {
      this.hostMessageListeners.delete(listener);
    };
  }

  // ---- 生命周期 ----

  override setBackgroundSuspended(suspended: boolean): void {
    if (this.activeProtocol === "tcp") {
      if (suspended) {
        this.tcp.pauseBackground();
      } else {
        this.tcp.resumeBackground();
      }
      return;
    }
    super.setBackgroundSuspended(suspended);
  }

  /**
   * 屏幕常亮（持续轮询 / 追踪期间）：由宿主 `SetThreadExecutionState` 实现。
   * 失败不影响通信（常亮只是体验项），但不静默：记录到控制台供排障。
   */
  setKeepScreenOn(enabled: boolean): void {
    this.bridge.setKeepScreenOn({ enabled }).catch((error: unknown) => {
      console.warn("[mamep] keep screen on failed", error);
    });
  }

  override async dispose(): Promise<void> {
    this.hostConnectionListeners.clear();
    this.hostCommLogListeners.clear();
    this.hostMessageListeners.clear();
    this.hostPollResultListeners.clear();
    this.hostTraceListeners.clear();
    await this.tcp.dispose();
    await super.dispose();
    this.activeProtocol = null;
    this.tcpProfile = null;
    this.tcpConnectionState = "disconnected";
  }
}
