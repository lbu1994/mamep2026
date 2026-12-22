import { hostStoredSheetCheck } from "../../persistence/host-stored-sheet";
import type { CommunicationLogEvent, ConnectionState } from "@mamep2026/communication";
import { createMamepError, fail } from "@mamep2026/domain";
import type {
  BrowserCompatibility,
  PlatformCapabilities,
  PollResultEvent,
  Result,
  TcpConnectionProfile,
  Workspace,
  WorkspaceRecoveryInfo,
  AddressTransformConfig,
} from "@mamep2026/domain";
import type { ApplicationMessage } from "@mamep2026/logging";
import {
  commLogEventFromPayload,
  electronCapabilities,
  fromResultPayload,
  type AppMessagePayload,
  type CommLogEventPayload,
  type MamepHostApi,
  type MamepHostEvent,
  type PollResultEventPayload,
  type SerialDeviceHandle,
  type SerialPortOption,
  type TraceSamplePayload,
} from "@mamep2026/platform-api";
import type { PluginRegistry } from "@mamep2026/plugin-api/host";
import {
  BrowserPlatformHost,
  usbDeviceLabel,
  type Serial,
  type SerialPort,
  type WebSerialHandle,
} from "@mamep2026/platform-web";
import type { SaveStatus } from "@mamep2026/workspace";
import type { TraceSampleEvent } from "@mamep2026/ui";
import { BrowserAppHost, deriveCapabilities } from "../browser/AppHost";
import { BridgePluginStore } from "../../plugins/bridge-plugin-store";
import { FileWorkspaceRepository } from "../../persistence/file-workspace-repository";
import type { ElectronAppHostOptions } from "./electron-app-host";

export abstract class ElectronHostEnvironment {
  /** 能力矩阵派生：基础能力 + 已启用插件贡献的协议扩展 / 表类型。 */
  get capabilities(): PlatformCapabilities {
    return deriveCapabilities(electronCapabilities, this.pluginRegistry);
  }

  readonly isMockMode = false;

  /** 桌面端不走浏览器兼容性提示（串口能力经能力矩阵声明）。 */
  readonly browserCompatibility: BrowserCompatibility | null = null;

  readonly pluginRegistry: PluginRegistry;

  loadPageRuntime() {
    return import("@mamep2026/platform-web/page-runtime");
  }

  readonly appVersion = __APP_VERSION__;

  readonly platform = "electron" as const;

  protected readonly bridge: MamepHostApi;

  /** 主进程桥事件退订（dispose 时调用；StrictMode 重复挂载时保证旧 host 不再接收事件）。 */
  protected readonly disposeBridgeEvents: () => void;

  protected readonly platformHost: BrowserPlatformHost;

  protected readonly inner: BrowserAppHost;

  private readonly serial: Serial | undefined;

  /** 挂起的选择会话：enumerateSerialPorts 触发的 requestPort()（等待主进程 callback 后 resolve）。 */
  private pendingRequestPort: Promise<SerialPort> | null = null;

  /** enumerateSerialPorts 等待 serial-ports-available 事件（主进程转发端口列表）的 resolver。 */
  private pendingPortsResolve: ((ports: SerialPortOption[]) => void) | null = null;

  /**
   * 已授权端口快照（getPorts / requestPort 直接 resolve 的端口）：
   * requestPort 未经主进程事件直接 resolve 时（测试 fake 等），以此为下拉选项并映射端口对象。
   */
  private authorizedPorts: SerialPort[] = [];

  /** 已选端口标签（Electron 枚举路径下覆盖 inner 的记录）。 */
  protected portLabel: string | null = null;

  // ---- 混合模式（两端 TCP 接线）：RTU 本地（inner）/ TCP 主进程远程代理 ----
  /** 当前活动协议（RTU 复用浏览器 Web Serial 路径；TCP 走主进程远程会话）。 */
  protected activeProtocol: "rtu" | "tcp" | null = null;

  /** TCP 连接配置本地镜像（通信属性摘要用）。 */
  protected tcpProfile: TcpConnectionProfile | null = null;

  protected tcpAddressTransform: AddressTransformConfig | null = null;

  protected currentTcpUnitId = 0;

  /** TCP 连接状态本地镜像（connection-state 事件刷新）。 */
  protected tcpConnectionState: ConnectionState = "disconnected";

  protected readonly connectionListeners = new Set<(state: ConnectionState) => void>();

  protected readonly commLogListeners = new Set<(event: CommunicationLogEvent) => void>();

  protected readonly messageListeners = new Set<(message: ApplicationMessage) => void>();

  protected readonly pollResultListeners = new Set<(event: PollResultEvent) => void>();

  protected readonly traceListeners = new Set<(sample: TraceSampleEvent) => void>();

  constructor(bridge: MamepHostApi, options: ElectronAppHostOptions = {}) {
    this.bridge = bridge;
    this.serial = options.serial ?? navigator.serial;
    // 串口（enumerated）：Renderer 的 Chromium 即支持 navigator.serial，连接/读写仍复用
    // 浏览器 Web Serial 路径；串口使用下拉框枚举（主进程 select-serial-port
    // 转发端口列表 → serial-ports-available 事件 → 用户选择 → selectSerialPort 回传）。
    this.platformHost = new BrowserPlatformHost({ serial: this.serial });
    this.inner = new BrowserAppHost({
      capabilities: electronCapabilities,
      platform: this.platformHost,
      // 工作区持久化：主进程文件仓储薄桥（userData 目录版本化 JSON）。
      repository: options.repository ?? new FileWorkspaceRepository(bridge),
      mockTransport: false,
      // 插件持久化：主进程插件存储薄桥（userData 目录 plugins.json）。
      pluginStore: options.pluginStore ?? new BridgePluginStore(bridge),
      // codec 注册表：RTU 本地路径复用浏览器 AppHost。
      codecRegistry: options.codecRegistry,
      // 同步贡献注册面 + 地址变换解析。
      syncRegistries: options.syncRegistries,
      resolveAddressTransform: options.resolveAddressTransform,
      getDataTypeResolver: options.getDataTypeResolver,
    });
    this.pluginRegistry = this.inner.pluginRegistry;
    this.pluginRegistry.configureStoredSheetCheck(hostStoredSheetCheck(bridge));
    // RTU 本地会话事件（inner）转发到本 Host 的合并订阅集合（TCP 远程事件同样转发）。
    this.inner.subscribeConnectionState((state) => {
      for (const listener of this.connectionListeners) listener(state);
    });
    this.inner.subscribeCommLog((event) => {
      for (const listener of this.commLogListeners) listener(event);
    });
    this.inner.subscribeMessage((message) => {
      for (const listener of this.messageListeners) listener(message);
    });
    this.inner.subscribePollResult((pollResult) => {
      for (const listener of this.pollResultListeners) listener(pollResult);
    });
    this.inner.subscribeTraceSample((sample) => {
      for (const listener of this.traceListeners) listener(sample);
    });
    // 订阅主进程事件：serial-ports-available 携带可用端口列表（交给挂起的枚举）；
    // 主进程 TCP 会话事件（comm-log/poll-result/trace-sample/app-message/connection-state）
    // 转发到本 Host 的合并订阅集合。
    this.disposeBridgeEvents = bridge.onEvent((event: MamepHostEvent) => {
      if (event.kind === "serial-ports-available") {
        const { ports } = event.payload as { ports: SerialPortOption[] };
        this.pendingPortsResolve?.(ports);
        this.pendingPortsResolve = null;
        return;
      }
      this.handleSessionEvent(event);
    });
  }

  /** 主进程 TCP 会话事件分发：更新本地镜像并通知订阅者（payload 形状由 kind 契约保证）。 */
  private handleSessionEvent(event: MamepHostEvent): void {
    switch (event.kind) {
      case "plugin-host-state":
        this.pluginRegistry.applyHostSnapshot(event.payload);
        break;
      case "connection-state": {
        const { state } = event.payload as { state: ConnectionState };
        this.tcpConnectionState = state;
        for (const listener of this.connectionListeners) listener(state);
        break;
      }
      case "comm-log": {
        const { event: payload } = event.payload as {
          event: CommLogEventPayload;
        };
        const logEvent = commLogEventFromPayload(payload);
        for (const listener of this.commLogListeners) listener(logEvent);
        break;
      }
      case "poll-result": {
        const payload = event.payload as PollResultEventPayload;
        const pollResult: PollResultEvent = {
          key: payload.key,
          sheetId: payload.sheetId,
          address: payload.address,
          route: payload.route,
          ...(payload.rowFormat !== undefined && {
            rowFormat: payload.rowFormat,
          }),
          requestGeneration: payload.requestGeneration,
          connectionGeneration: payload.connectionGeneration,
          result: fromResultPayload(payload.result),
        };
        for (const listener of this.pollResultListeners) listener(pollResult);
        break;
      }
      case "trace-sample": {
        const { sample } = event.payload as { sample: TraceSamplePayload };
        for (const listener of this.traceListeners) listener(sample);
        break;
      }
      case "app-message": {
        const { message } = event.payload as { message: AppMessagePayload };
        const appMessage: ApplicationMessage = {
          timestamp: message.timestamp,
          level: message.level,
          messageKey: message.messageKey,
          detail: message.detail,
          ...(message.params !== undefined ? { params: message.params } : {}),
        };
        for (const listener of this.messageListeners) listener(appMessage);
        break;
      }
      default:
        break;
    }
  }

  // ---- 串口选择（enumerated：主进程转发列表 + 下拉框选择）----

  async enumerateSerialPorts(): Promise<Result<SerialPortOption[]>> {
    const serial = this.serial;
    if (serial === undefined) {
      return fail(
        createMamepError({
          code: "WEB_SERIAL_UNSUPPORTED",
          category: "capability",
          userMessageKey: "errors.webSerialUnsupported",
          technicalMessage: "Web Serial API is not supported in this context",
        }),
      );
    }
    // 若上次枚举的选择会话仍挂起，先取消，避免多个 requestPort 同时挂起。
    await this.cancelPendingPicker();
    // 触发系统枚举：requestPort() → 主进程 select-serial-port → 转发端口列表（事件）；
    // 若 requestPort 直接 resolve（测试 fake 或无需授权的场景），则以该端口作为唯一选项。
    const pick = serial.requestPort();
    this.pendingRequestPort = pick;
    const list = await Promise.race([
      new Promise<SerialPortOption[]>((resolve) => {
        this.pendingPortsResolve = resolve;
      }),
      pick.then(
        (port) => {
          this.pendingRequestPort = null;
          this.authorizedPorts = [port];
          return [this.toPortOption(port, 0)];
        },
        () => {
          // requestPort 直接失败（取消/无可用设备）：无端口可枚举。
          this.pendingRequestPort = null;
          return [];
        },
      ),
    ]);
    return { ok: true, value: list };
  }

  async selectSerialPort(portId?: string | null): Promise<Result<SerialDeviceHandle | null>> {
    const serial = this.serial;
    if (serial === undefined) {
      return fail(
        createMamepError({
          code: "WEB_SERIAL_UNSUPPORTED",
          category: "capability",
          userMessageKey: "errors.webSerialUnsupported",
          technicalMessage: "Web Serial API is not supported in this context",
        }),
      );
    }
    // 路径 1：挂起选择会话（主进程转发了完整端口列表）→ 回传选择给主进程解析 callback。
    if (this.pendingRequestPort !== null) {
      const pick = this.pendingRequestPort;
      this.pendingRequestPort = null;
      const bridgeResult = await this.bridge.selectSerialPort(portId ?? "");
      if (!bridgeResult.ok) return bridgeResult;
      try {
        const port = await pick;
        const label = usbDeviceLabel(port.getInfo());
        this.portLabel = label;
        const handle: WebSerialHandle = { id: label, label, port };
        return { ok: true, value: handle };
      } catch (cause) {
        // 主进程 callback("")（用户取消）→ requestPort reject NotFoundError → ok(null)。
        if (cause instanceof DOMException && cause.name === "NotFoundError") {
          return { ok: true, value: null };
        }
        return fail(
          createMamepError({
            code: "SERIAL_REQUEST_FAILED",
            category: "permission",
            userMessageKey: "errors.serialRequestFailed",
            technicalMessage: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
        );
      }
    }
    // 路径 2：无挂起会话（requestPort 直接 resolve 的已授权快照，如测试 fake）→ 直接取端口。
    const index = Number.parseInt(portId ?? "", 10);
    const port = Number.isNaN(index) ? undefined : this.authorizedPorts[index];
    if (port === undefined) {
      // 无效/取消选择。
      return { ok: true, value: null };
    }
    const label = usbDeviceLabel(port.getInfo());
    this.portLabel = label;
    const handle: WebSerialHandle = { id: label, label, port };
    return { ok: true, value: handle };
  }

  /** 取消挂起的选择会话（重枚举/关闭弹窗时调用）；无挂起会话则无操作。 */
  protected async cancelPendingPicker(): Promise<void> {
    const pick = this.pendingRequestPort;
    if (pick === null) return;
    this.pendingRequestPort = null;
    this.pendingPortsResolve = null;
    // 通知主进程取消（空串 = 取消）；主进程无挂起请求时返回错误，忽略即可。
    await this.bridge.selectSerialPort("").catch(() => undefined);
    // 吞掉挂起 requestPort 的拒绝（NotFoundError），避免 unhandled rejection。
    await pick.catch(() => undefined);
  }

  private toPortOption(port: SerialPort, index: number): SerialPortOption {
    return { portId: String(index), label: usbDeviceLabel(port.getInfo()) };
  }

  // ---- 工作区（复用浏览器路径：IndexedDB 自动保存/会话恢复，与浏览器一致）----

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
}
