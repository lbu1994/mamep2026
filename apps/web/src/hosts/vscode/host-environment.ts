import { hostStoredSheetCheck } from "../../persistence/host-stored-sheet";
import type { CommunicationLogEvent, ConnectionState } from "@mamep2026/communication";
import type {
  BrowserCompatibility,
  PlatformCapabilities,
  PollResultEvent,
  Result,
  RtuConnectionProfile,
  TcpConnectionProfile,
  Workspace,
  WorkspaceRecoveryInfo,
} from "@mamep2026/domain";
import type { ApplicationMessage } from "@mamep2026/logging";
import {
  commLogEventFromPayload,
  fromResultPayload,
  vscodeCapabilities,
  type AppMessagePayload,
  type ColorThemeKind,
  type CommLogEventPayload,
  type MamepHostEvent,
  type PollResultEventPayload,
  type SerialPortOption,
  type TraceSamplePayload,
  type VscodeHostApi,
} from "@mamep2026/platform-api";
import type { PluginRegistry } from "@mamep2026/plugin-api/host";
import { buildVscodeTheme, readVscodeCssVars, type CssVarSource } from "@mamep2026/ui-theme";
import { BrowserPlatformHost } from "@mamep2026/platform-web";
import { FileWorkspaceRepository } from "../../persistence/file-workspace-repository";
import type { SaveStatus } from "@mamep2026/workspace";
import { useAppStore } from "@mamep2026/ui";
import type { TraceSampleEvent } from "@mamep2026/ui";
import { BrowserAppHost, deriveCapabilities } from "../browser/AppHost";
import { BridgePluginStore } from "../../plugins/bridge-plugin-store";
import type { VscodeAppHostOptions } from "./vscode-app-host";

/** 默认帧调度：requestAnimationFrame，无则回退 setTimeout（测试 node 环境不触发）。 */
function defaultScheduleFrame(cb: () => void): void {
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => cb());
  } else {
    setTimeout(cb, 0);
  }
}

/** 从枚举结果中取端口显示标签（未匹配时回退端口 id）。 */
export function portLabelOf(ports: SerialPortOption[], portId: string): string {
  return ports.find((p) => p.portId === portId)?.label ?? portId;
}

export abstract class VscodeHostEnvironment {
  /** 能力矩阵派生：基础能力 + 已启用插件贡献的协议扩展 / 表类型。 */
  get capabilities(): PlatformCapabilities {
    return deriveCapabilities(vscodeCapabilities, this.pluginRegistry);
  }

  readonly isMockMode = false;

  /** 桌面端不走浏览器兼容性提示（串口能力经能力矩阵声明）。 */
  readonly browserCompatibility: BrowserCompatibility | null = null;

  readonly pluginRegistry: PluginRegistry;

  loadPageRuntime() {
    return import("@mamep2026/platform-web/page-runtime");
  }

  readonly appVersion = __APP_VERSION__;

  readonly platform = "vscode" as const;

  protected readonly bridge: VscodeHostApi;

  /** 桥事件退订（dispose 时调用；StrictMode 重复挂载时保证旧 host 不再接收事件）。 */
  protected readonly disposeBridgeEvents: () => void;

  /** Reuse autosave orchestration with the VSCode host repository. */
  protected readonly inner: BrowserAppHost;

  /** 主题 CSS 变量读取源（惰性委托 getComputedStyle；测试注入 fake）。 */
  private readonly cssVarSource: CssVarSource;
  private themeRevision = 0;
  private disposed = false;

  /** 帧调度（主题事件后延迟重读 CSS 变量）。 */
  private readonly scheduleFrame: (cb: () => void) => void;

  // 远程会话本地镜像（RPC 往返前的同步读取缓存）。
  protected connectionState: ConnectionState = "disconnected";

  protected currentProfile: RtuConnectionProfile | TcpConnectionProfile | null = null;

  protected currentSlaveAddress = 1;

  protected portLabel: string | null = null;

  protected lastEnumeratedPorts: SerialPortOption[] = [];

  protected readonly connectionListeners = new Set<(state: ConnectionState) => void>();

  protected readonly commLogListeners = new Set<(event: CommunicationLogEvent) => void>();

  protected readonly messageListeners = new Set<(message: ApplicationMessage) => void>();

  protected readonly pollResultListeners = new Set<(event: PollResultEvent) => void>();

  protected readonly traceListeners = new Set<(sample: TraceSampleEvent) => void>();

  constructor(bridge: VscodeHostApi, options: VscodeAppHostOptions = {}) {
    this.bridge = bridge;
    // 工作区/剪贴板/插件注册表复用浏览器路径；通信不走 inner（经 RPC 到 Extension Host）。
    this.inner = new BrowserAppHost({
      capabilities: vscodeCapabilities,
      platform: new BrowserPlatformHost({}),
      repository: options.repository ?? new FileWorkspaceRepository(bridge),
      mockTransport: false,
      // 插件持久化：Extension Host globalState 经 vscode-bridge 薄桥。
      pluginStore: options.pluginStore ?? new BridgePluginStore(bridge),
      // 同步贡献注册面 + 地址变换解析。
      syncRegistries: options.syncRegistries,
      resolveAddressTransform: options.resolveAddressTransform,
      getDataTypeResolver: options.getDataTypeResolver,
    });
    this.pluginRegistry = this.inner.pluginRegistry;
    this.pluginRegistry.configureStoredSheetCheck(hostStoredSheetCheck(bridge));
    this.pluginRegistry.configureHostContributions(true);
    this.cssVarSource = options.cssVarSource ??
      // 惰性委托：构造时不触碰 DOM（测试 node 环境安全），读取时才访问 document。
      {
        getPropertyValue: (name) =>
          getComputedStyle(document.documentElement).getPropertyValue(name),
      };
    this.scheduleFrame = options.scheduleFrame ?? defaultScheduleFrame;
    // 主题：初始化查询 + 订阅宿主 color-theme-changed 事件，映射共享 store 的 antd 主题
    // （完整令牌映射 buildVscodeTheme）；Host 与应用同生命周期，无需退订。
    void this.applyColorThemeFromHost();
    this.scheduleApplyHostTheme();
    // 桥事件订阅：dispose 时退订（StrictMode 双挂载下避免旧 host 残留订阅重复投递）。
    const unsubscribe = bridge.onEvent((event: MamepHostEvent) => {
      this.handleHostEvent(event);
    });
    this.disposeBridgeEvents = () => {
      this.disposed = true;
      unsubscribe();
    };
  }

  /** 宿主事件分发：会话事件 → 本地缓存 + 订阅者（payload 形状由 kind 契约保证，Zod 已校验）。 */
  private handleHostEvent(event: MamepHostEvent): void {
    switch (event.kind) {
      case "plugin-host-state":
        this.pluginRegistry.applyHostSnapshot(event.payload);
        break;
      case "color-theme-changed": {
        const { theme } = event.payload as { theme: ColorThemeKind };
        this.themeRevision++;
        useAppStore.getState().setSystemTheme(theme);
        // 主题变化后重读 CSS 变量并重建完整令牌（生产变量更新可能晚于事件，延迟一帧）。
        this.scheduleApplyHostTheme();
        break;
      }
      case "connection-state": {
        const { state } = event.payload as { state: ConnectionState };
        this.connectionState = state;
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
      case "serial-ports-available":
        // VSCode 枚举走请求-响应（serial-enumerate），不使用本事件。
        break;
    }
  }

  private async applyColorThemeFromHost(): Promise<void> {
    const revision = this.themeRevision;
    const result = await this.bridge.getColorTheme();
    if (result.ok && !this.disposed && revision === this.themeRevision) {
      useAppStore.getState().setSystemTheme(result.value);
      this.scheduleApplyHostTheme();
    }
  }

  /**
   * 装配完整主题令牌：立即读一次 + 下一帧再读一次。
   * - 生产：color-theme-changed 先于 CSS 变量更新到达时，第二帧读到新值；
   * - dev：主 frame 主题颜色中继（postMessage）可能晚于本方法首读，第二帧兜底。
   * 幂等：同值 setThemeConfig 无可见变化。
   */
  private scheduleApplyHostTheme(): void {
    this.applyHostTheme();
    this.scheduleFrame(() => this.applyHostTheme());
  }

  private applyHostTheme(): void {
    if (this.disposed) return;
    const colors = readVscodeCssVars(this.cssVarSource);
    const dark = useAppStore.getState().systemTheme === "dark";
    useAppStore.getState().setThemeConfig(buildVscodeTheme(colors, dark));
  }

  // Workspace autosave delegates storage and recovery to the Extension Host.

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
