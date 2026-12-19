import type {
  PlatformCapabilities,
  PollResultEvent,
  Result,
  TcpConnectionProfile,
  Workspace,
  WorkspaceRecoveryInfo,
} from "@mamep2026/domain";
import { fail } from "@mamep2026/domain";
import type { CommunicationLogEvent, ConnectionState } from "@mamep2026/communication";
import { TcpSessionHost } from "@mamep2026/application";
import type { ApplicationMessage } from "@mamep2026/logging";
import type { PlatformHost, SerialDeviceHandle, SerialPortOption } from "@mamep2026/platform-api";
import type { PluginRegistry } from "@mamep2026/plugin-api/host";
import type { SaveStatus } from "@mamep2026/workspace";
import type { TraceSampleEvent } from "@mamep2026/ui";
import {
  AndroidPlatformHost,
  AndroidTextFileHost,
  androidCapabilities,
  serialUnsupportedError,
  type AndroidAppLifecycleBridge,
} from "@mamep2026/platform-android";
import { BrowserAppHost, deriveCapabilities } from "../browser/AppHost";
import type { AndroidAppHostOptions } from "./android-app-host";

/**
 * 平台宿主的串口面（enumerated 平台专用）。
 * 不在 `PlatformHost` 里是因为浏览器宿主没有枚举语义；用结构化判定而非 `instanceof`，
 * 使测试可以注入自定义宿主。
 */
interface AndroidSerialHostPort {
  listSerialPorts(): Promise<Result<SerialPortOption[]>>;
  selectSerialPort(portId: string | null): Promise<Result<SerialDeviceHandle | null>>;
}

function hasSerialApi(host: unknown): host is AndroidSerialHostPort {
  const record = host as Partial<AndroidSerialHostPort> | null;
  return (
    typeof record?.listSerialPorts === "function" && typeof record?.selectSerialPort === "function"
  );
}

export abstract class AndroidHostEnvironment {
  /** 基础能力：装配期由 composition root 注入（含运行时探测结果）。 */
  private readonly baseCapabilities: PlatformCapabilities;

  /** 能力矩阵派生：基础能力 + 已启用插件贡献的协议扩展 / 表类型。 */
  get capabilities(): PlatformCapabilities {
    return deriveCapabilities(this.baseCapabilities, this.pluginRegistry);
  }

  readonly isMockMode: boolean;

  /** Android 不走浏览器 Web Serial 兼容性提示（串口能力由能力矩阵如实声明）。 */
  readonly browserCompatibility = null;

  readonly pluginRegistry: PluginRegistry;

  loadPageRuntime() {
    return import("@mamep2026/platform-web/page-runtime");
  }

  readonly appVersion = __APP_VERSION__;

  readonly platform = "android" as const;

  protected readonly platformHost: PlatformHost;

  protected readonly files: AndroidTextFileHost | null;

  protected readonly inner: BrowserAppHost;

  protected readonly tcp: TcpSessionHost;

  /** 平台宿主的串口面（enumerated 平台专用）；注入的自定义宿主不提供则为 null。 */
  private readonly serialHost: AndroidSerialHostPort | null;

  /** 应用生命周期桥（`@capacitor/app`）；未注入时为 null（无硬件返回键）。 */
  private readonly appLifecycle: AndroidAppLifecycleBridge | null;

  /** 当前活动协议（rtu / tcp）。 */
  protected activeProtocol: "rtu" | "tcp" | null = null;

  /** TCP 连接配置本地镜像（通信属性摘要用）。 */
  protected tcpProfile: TcpConnectionProfile | null = null;

  protected currentTcpUnitId = 0;

  protected tcpConnectionState: ConnectionState = "disconnected";

  /** 已选串口标签（enumerated 路径由本 Host 记录，供通信属性与 bottom panel 展示）。 */
  protected portLabel: string | null = null;

  protected readonly connectionListeners = new Set<(state: ConnectionState) => void>();

  protected readonly commLogListeners = new Set<(event: CommunicationLogEvent) => void>();

  protected readonly messageListeners = new Set<(message: ApplicationMessage) => void>();

  protected readonly pollResultListeners = new Set<(event: PollResultEvent) => void>();

  protected readonly traceListeners = new Set<(sample: TraceSampleEvent) => void>();

  constructor(options: AndroidAppHostOptions) {
    const platformHost =
      options.platformHost ?? new AndroidPlatformHost({ bridge: options.bridge });
    this.platformHost = platformHost;
    this.files = options.fileBridge ? new AndroidTextFileHost(options.fileBridge) : null;
    this.serialHost = hasSerialApi(platformHost) ? platformHost : null;
    this.appLifecycle = options.appLifecycle ?? null;
    this.isMockMode = options.mockTransport === true;
    this.baseCapabilities = options.capabilities ?? androidCapabilities;

    this.inner = new BrowserAppHost({
      pluginSession: () =>
        this.activeProtocol === "tcp" ? this.tcp.getSession() : this.inner.getSession(),
      // 能力矩阵如实传递给 inner（UI 依据 `host.capabilities` 门控 RTU/TCP 入口/插件安装）。
      capabilities: this.baseCapabilities,
      // Android 无 Web Serial：inner 的兼容性检测结果不使用（本类 browserCompatibility 恒 null）。
      compatibilityEnv: { serial: undefined, isSecureContext: true },
      platform: this.platformHost,
      repository: options.repository,
      mockTransport: false,
      ...(options.pluginStore !== undefined ? { pluginStore: options.pluginStore } : {}),
      ...(options.codecRegistry !== undefined ? { codecRegistry: options.codecRegistry } : {}),
      ...(options.syncRegistries !== undefined ? { syncRegistries: options.syncRegistries } : {}),
      ...(options.resolveAddressTransform !== undefined
        ? { resolveAddressTransform: options.resolveAddressTransform }
        : {}),
      ...(options.getDataTypeResolver !== undefined
        ? { getDataTypeResolver: options.getDataTypeResolver }
        : {}),
    });
    this.pluginRegistry = this.inner.pluginRegistry;
    this.pluginRegistry.subscribe(() => {
      if (this.activeProtocol === "tcp") this.tcp.getSession()?.reconcilePluginContributions();
    });

    // TCP 会话（本地）：传输经平台宿主打开；自动重连复用同一工厂。
    this.tcp = new TcpSessionHost({
      ...(options.codecRegistry ? { codecRegistry: options.codecRegistry } : {}),
      ...(options.resolveAddressTransform
        ? { resolveAddressTransform: options.resolveAddressTransform }
        : {}),
      ...(options.getDataTypeResolver !== undefined
        ? { getDataTypeResolver: options.getDataTypeResolver }
        : {}),
      clock: options.clock ?? this.platformHost.clock,
      events: {
        onLog: (event) => {
          // TCP 活动时 inner 不产生会话事件；直接转发。
          for (const listener of this.commLogListeners) listener(event);
        },
        onStateChange: (state) => {
          this.tcpConnectionState = state;
          for (const listener of this.connectionListeners) listener(state);
        },
        onPollResult: (pollResult) => {
          for (const listener of this.pollResultListeners) listener(pollResult);
        },
        onTraceSample: (sample) => {
          for (const listener of this.traceListeners) listener(sample);
        },
        onMessage: (message) => {
          for (const listener of this.messageListeners) listener(message);
        },
      },
      openTransport: (profile) => this.platformHost.openTcpTransport(profile),
    });

    // inner（RTU 侧）事件转发到本 Host 的合并订阅集合；TCP 活动时不重复上报。
    this.inner.subscribeConnectionState((state) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.connectionListeners) listener(state);
    });
    this.inner.subscribeCommLog((event) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.commLogListeners) listener(event);
    });
    this.inner.subscribeMessage((message) => {
      for (const listener of this.messageListeners) listener(message);
    });
    this.inner.subscribePollResult((pollResult) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.pollResultListeners) listener(pollResult);
    });
    this.inner.subscribeTraceSample((sample) => {
      if (this.activeProtocol === "tcp") return;
      for (const listener of this.traceListeners) listener(sample);
    });
  }

  // ---- 插件系统（委托 inner：加载已安装插件并装配执行面）----
  startPlugins(): Promise<void> {
    return this.inner.startPlugins();
  }

  /** 等待最新插件快照落盘（安装确认后 / 卸载前）。 */
  flushPlugins(): Promise<Result<void>> {
    return this.inner.flushPlugins();
  }

  // ---- 工作区（委托 inner：IndexedDB 仓储 + 自动保存，与浏览器端同路径）----
  loadWorkspace(): Promise<Result<Workspace>> {
    return this.inner.loadWorkspace();
  }

  recoverWorkspace(): Promise<Result<Workspace>> {
    return this.inner.recoverWorkspace();
  }

  exportWorkspaceRecovery(): Promise<Result<string>> {
    return this.inner.exportWorkspaceRecovery();
  }

  resetWorkspace(): Promise<Result<Workspace>> {
    return this.inner.resetWorkspace();
  }

  scheduleSave(workspace: Workspace): void {
    this.inner.scheduleSave(workspace);
  }

  flush(): Promise<Result<void>> {
    return this.inner.flush();
  }

  getWorkspaceRecoveryInfo(): WorkspaceRecoveryInfo | null {
    return this.inner.getWorkspaceRecoveryInfo();
  }

  getSaveStatus(): SaveStatus {
    return this.inner.getSaveStatus();
  }

  subscribeSaveStatus(listener: (status: SaveStatus) => void): () => void {
    return this.inner.subscribeSaveStatus(listener);
  }

  // ---- 串口（USB-RS485，USB Host + enumerated 下拉）----
  /** Android 无 Web Serial（能力矩阵 `serialPorts:"enumerated"`，UI 走下拉分支）。 */
  supportsWebSerial(): boolean {
    return false;
  }

  /** 枚举 USB 串口（委托平台宿主：Capacitor 桥 listSerialPorts + Zod 校验）。 */
  async enumerateSerialPorts(): Promise<Result<SerialPortOption[]>> {
    if (this.serialHost === null) {
      return fail(
        serialUnsupportedError("android serial enumeration requires AndroidPlatformHost"),
      );
    }
    return this.serialHost.listSerialPorts();
  }

  /** 按 portId 选择端口；成功时记录 portLabel（会话标签用）。 */
  async selectSerialPort(portId?: string | null): Promise<Result<SerialDeviceHandle | null>> {
    if (this.serialHost === null) {
      return fail(serialUnsupportedError("android serial selection requires AndroidPlatformHost"));
    }
    const selected = await this.serialHost.selectSerialPort(portId ?? null);
    if (selected.ok && selected.value !== null) {
      this.portLabel = selected.value.label;
    } else if (selected.ok) {
      this.portLabel = null;
    }
    return selected;
  }

  /**
   * 应用进入/离开后台：按活动协议路由到本地会话宿主。
   * 后台暂停轮询/追踪（保留配置），回前台按原配置恢复；幂等。
   */
  setBackgroundSuspended(suspended: boolean): void {
    if (this.activeProtocol === "tcp") {
      if (suspended) {
        this.tcp.pauseBackground();
      } else {
        this.tcp.resumeBackground();
      }
      return;
    }
    this.inner.setBackgroundSuspended(suspended);
  }

  /** 屏幕常亮（KeepAwake）：持续轮询/追踪期间保持屏幕不休眠（仅 Android 实现）。 */
  setKeepScreenOn(enabled: boolean): void {
    if (this.platformHost instanceof AndroidPlatformHost) {
      this.platformHost.setKeepScreenOn(enabled);
    }
  }

  /**
   * 硬件返回键：`handler` 返回 `true`（已关掉覆盖层）时不做事；
   * 未消费时最小化应用（Android 惯例：根页面退到后台而非退出进程）。
   *
   * 桥不可用（`@capacitor/app` 未装配）时返回 `null`，调用方退回系统默认行为。
   * 订阅是异步建立的：`handler` 可能已订阅但在途，用 `disposed` 标记保证取消语义正确
   * （已取消则立即退订，不遗漏监听器）。
   */
  onHardwareBack(handler: () => boolean): (() => void) | null {
    const lifecycle = this.appLifecycle;
    if (lifecycle === null) return null;
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    void lifecycle
      .onBackButton(() => {
        if (handler()) return true;
        // 未消费 → 最小化；仍回答“已处理”，避免 Capacitor 默认退出应用。
        void lifecycle.minimizeApp().catch(() => {
          // 最小化失败不阻断返回键链路（详见 capacitor-app.ts）。
        });
        return true;
      })
      .then((off) => {
        if (disposed) {
          off();
          return;
        }
        unsubscribe = off;
      })
      .catch(() => {
        // 桥不可用（插件未注册）：静默降级为无返回键拦截。
      });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }
}
