import type {
  MamepError,
  PlatformCapabilities,
  PollResultEvent,
  Result,
  AddressTransform,
} from "@mamep2026/domain";
import {
  browserCapabilities,
  createMamepError,
  FULL_BROWSER_COMPATIBILITY,
  type BrowserCompatibility,
} from "@mamep2026/domain";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import { RtuSessionHost } from "@mamep2026/application";
import { createPluginCommunicationApi } from "@mamep2026/application";
import { createWebPluginRemoteRuntime } from "@mamep2026/platform-web";
import type {
  Clock,
  CodecRegistry,
  CommunicationLogEvent,
  CommunicationSession,
  ConnectionState,
} from "@mamep2026/communication";
import type { ApplicationMessage } from "@mamep2026/logging";
import { ApplicationMessageStore, CommunicationLogStore } from "@mamep2026/logging";
import type { PlatformHost } from "@mamep2026/platform-api";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PluginPersistenceCoordinator,
  PluginRegistry,
  type PluginResource,
  supportsPluginCapability,
  createUnavailableCommunicationApi,
} from "@mamep2026/plugin-api/host";
import type {
  PluginIntegrity,
  PluginManifest,
  PluginRemoteRuntime,
  PluginStorePort,
  PluginHostSyncRegistries,
} from "@mamep2026/plugin-api/host";
import type { SaveStatus, WorkspaceRepositoryPort } from "@mamep2026/workspace";
import { AutoSaveCoordinator } from "@mamep2026/workspace";
import type { TraceSampleEvent } from "@mamep2026/ui";
import {
  detectBrowserCompatibility,
  detectFromBrowser,
  installMockHooks,
  MockTransport,
  type CompatibilityEnv,
} from "@mamep2026/platform-web";
import { yieldToMainThread as defaultYieldToMainThread } from "../../app/main-thread-scheduler";

export interface AppHostOptions {
  capabilities?: PlatformCapabilities;
  /**
   * 运行平台标识（默认 "browser"）。WinForm（WebView2）宿主继承本类，以 "winform" 标识自身；
   * 其余行为（Web Serial / IndexedDB）与浏览器路径一致。
   */
  platformName?:
    "browser" | "electron" | "vscode" | "android" | "winform" | undefined;
  /**
   * 浏览器兼容性检测输入（PRD §8.3 / §15.7）：默认从真实 window/navigator 读取；
   * 单测与 e2e 开发覆盖（?compatMiss=1）可注入。桌面端不适用。
   */
  compatibilityEnv?: CompatibilityEnv | undefined;
  platform: PlatformHost | null;
  repository: WorkspaceRepositoryPort;
  mockTransport: boolean;
  simulationOnly?: boolean;
  /**
   * 插件存储端口：提供时启动时加载已安装插件并按 executionMode
   * 装配执行面、在注册/启用变化时持久化。浏览器=IndexedDB、Electron/VSCode=主进程/扩展宿主
   * 持久化经桥。缺省不装配（无持久化，则无手动安装能力）。
   */
  pluginStore?: PluginStorePort | undefined;
  /**
   * codec 注册表：插件 activate 经 ctx.registries.protocol 注册；connect 时按
   * 活动表类型路由 codecId 会话（软件仅提供调用接口）。缺省不装配（纯 RTU/TCP）。
   */
  codecRegistry?: CodecRegistry | undefined;
  /**
   * 同步贡献注册面：插件 `activate(ctx)` 经 `ctx.registries` 注册
   * codec / dataType / addressTransform；由组合根（apps/web App.tsx）装配后注入注册表。
   */
  pluginSession?: () => CommunicationSession | null;
  syncRegistries?: PluginHostSyncRegistries | undefined;
  /**
   * 地址变换解析：经地址变换插件的
   * AddressTransformRegistry 解析 transformId → 变换；缺省不调整（核心不再内置变换）。
   */
  resolveAddressTransform?: ((transformId: string) => AddressTransform | null) | undefined;
  /** 当前激活的数据类型解析器：表格服务的类型校验与写入解析经它转发（插件启停即时生效）。 */
  getDataTypeResolver?: (() => DataTypeResolver) | undefined;
  /** 插件恢复逐项让出主线程（测试可注入；默认 Scheduler.yield / setTimeout）。 */
  yieldToMainThread?: (() => Promise<void>) | undefined;
}

/** 持久化错误的最小可读描述（结构化错误优先技术信息，其次 message）。 */
function pluginStoreErrorDetail(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const technical = (error as { technicalMessage?: unknown }).technicalMessage;
    if (typeof technical === "string" && technical.length > 0) return technical;
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) return code;
  }
  return error instanceof Error ? error.message : String(error);
}

/** 插件清单校验失败（安装/启动加载路径）。 */
export function pluginManifestInvalidError(message: string) {
  return createMamepError({
    code: "PLUGIN_MANIFEST_INVALID",
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginManifestInvalid",
    technicalMessage: message,
  });
}

/**
 * 能力矩阵派生：协议扩展 / 表类型 = 平台基础值 + **已启用**插件贡献
 * （平台不支持的能力仍不得由插件引入，基础值来自 platform-web / platform-node / platform-android）。
 * `getContributions` 已按插件启用状态与激活失败过滤。
 */
export function deriveCapabilities(
  base: PlatformCapabilities,
  registry: PluginRegistry,
): PlatformCapabilities {
  const protocolExtensions = new Set(base.protocolExtensions);
  for (const contribution of registry.getContributions<{
    protocolId: string;
  }>("protocols")) {
    protocolExtensions.add(contribution.payload.protocolId);
  }
  const tableTypes = new Set(base.tableTypes);
  for (const contribution of registry.getContributions<{
    id: string;
    protocolId: string;
  }>("tableTypes")) {
    tableTypes.add(`${contribution.pluginId}:${contribution.payload.id}`);
  }
  return {
    ...base,
    protocolExtensions: [...protocolExtensions],
    tableTypes: [...tableTypes],
  };
}

export abstract class BrowserEnvironment {
  /** 基础能力：协议扩展 / 表类型由 `get capabilities()` 叠加插件贡献派生。 */
  protected readonly baseCapabilities: PlatformCapabilities;

  /**
   * 平台能力矩阵（docs/TECH_DESIGN.md §7）：基础能力 + 已启用插件贡献的协议扩展/表类型。
   * 读取即派生——UI 需在插件安装/启停后重新渲染才能看到新能力
   * （app-store 的 pluginsVersion 承担响应式信号）。
   */
  get capabilities(): PlatformCapabilities {
    return deriveCapabilities(this.baseCapabilities, this.pluginRegistry);
  }

  readonly appVersion = __APP_VERSION__;

  readonly platform: NonNullable<AppHostOptions["platformName"]>;

  readonly pluginRegistry: PluginRegistry;

  loadPageRuntime() {
    return import("@mamep2026/platform-web/page-runtime");
  }

  /** 贡献点注册表：注册内置贡献点并注入 PluginRegistry 校验插件 contributes。 */
  private readonly contributionRegistry: ContributionPointRegistry;

  readonly isMockMode: boolean;

  /** 浏览器兼容性检测结果（PRD §8.3 / §15.7 / TECH_DESIGN §40.2）。 */
  readonly browserCompatibility: BrowserCompatibility;

  protected readonly platformHost: PlatformHost | null;

  protected readonly repository: WorkspaceRepositoryPort;

  protected readonly clock: Clock;

  protected readonly mockTransportInstance: MockTransport | null;

  protected readonly messageStore = new ApplicationMessageStore(2000);

  private readonly commLogStore = new CommunicationLogStore(10000);

  protected readonly autoSave: AutoSaveCoordinator;

  /** 插件持久化协调器：null = 未注入插件存储端口（纯内存）。 */
  protected readonly pluginPersistence: PluginPersistenceCoordinator | null;

  /** 插件存储端口：null = 无手动安装能力（纯内存 / 测试）。 */
  protected readonly pluginStore: PluginStorePort | null;

  /** 启动时插件存储读取失败：持久化不会启动，安装必须明确失败而不是静默丢失。 */
  protected pluginStoreLoadError: MamepError | null = null;

  /** 清理不可用插件记录的进行中操作（并发点击复用同一结果）。 */
  protected pluginCleanup: Promise<Result<{ removed: number }>> | null = null;

  /** codec 注册表：插件 activate 填充；connect 按活动表协议路由。 */
  protected readonly codecRegistry: CodecRegistry | null;

  /** 地址变换解析：地址变换插件注册表经装配注入。 */
  protected readonly resolveAddressTransform:
    ((transformId: string) => AddressTransform | null) | null;

  private readonly getDataTypeResolver: (() => DataTypeResolver) | null;

  protected readonly yieldToMainThread: () => Promise<void>;

  /** RTU 会话宿主（Application 层）：会话/轮询/追踪/读写的单一编排，浏览器与 VSCode 共用。 */
  protected readonly rtu: RtuSessionHost;

  /** 当前会话从站地址（每表独立）：UI 切换表/修改值时同步，连接时作为初始值。 */
  protected currentSlaveAddress = 1;

  /** 当前选中端口显示标签（connect 时传给 rtu 供通信属性展示）。 */
  protected portLabel: string | null = null;

  protected readonly connectionListeners = new Set<(state: ConnectionState) => void>();

  protected readonly commLogListeners = new Set<(event: CommunicationLogEvent) => void>();

  protected readonly messageListeners = new Set<(message: ApplicationMessage) => void>();

  protected readonly saveListeners = new Set<(status: SaveStatus) => void>();

  protected readonly pollResultListeners = new Set<(event: PollResultEvent) => void>();

  protected readonly traceListeners = new Set<(sample: TraceSampleEvent) => void>();

  protected pluginPreview: {
    source: string;
    resources: PluginResource[];
    integrity: PluginIntegrity;
    manifest: PluginManifest;
    signal?: AbortSignal;
  } | null = null;

  protected pendingPluginPreview: AbortController | null = null;

  protected hostDisposed = false;

  protected readonly loadingPluginRuntimes = new Map<PluginRemoteRuntime, string>();

  protected readonly pluginEnableRequests = new Map<string, object>();

  protected readonly releasedPluginRuntimes = new WeakMap<PluginRemoteRuntime, Promise<void>>();
  constructor(options: AppHostOptions) {
    this.platform = options.platformName ?? "browser";
    this.baseCapabilities = options.capabilities ?? browserCapabilities;
    this.platformHost = options.platform;
    this.repository = options.repository;
    this.isMockMode = options.mockTransport;
    // 浏览器兼容性检测（PRD §8.3 / §15.7）：mock 为 dev 模拟传输，不依赖 Web Serial，
    // 视为全部可用；否则按注入环境（默认真实 window/navigator）检测。
    this.browserCompatibility =
      this.isMockMode || options.simulationOnly
        ? FULL_BROWSER_COMPATIBILITY
        : detectBrowserCompatibility(
            options.compatibilityEnv ?? detectFromBrowser(),
          );
    // 贡献点注册表：注册 10 个内置贡献点，插件 contributes 按点校验；
    // 消费方由 UI 层经 host.pluginRegistry.getContributions(id) 读取（启用/失败过滤）。
    this.contributionRegistry = new ContributionPointRegistry();
    for (const point of BUILTIN_CONTRIBUTION_POINTS) {
      this.contributionRegistry.registerPoint(point);
    }
    this.pluginRegistry = this.createRegistry(options);
    this.pluginRegistry.subscribe(() => this.rtu.getSession()?.reconcilePluginContributions());
    this.clock = options.platform?.clock ?? {
      now: () => Date.now(),
      schedule: (cb, ms) => {
        const id = setTimeout(cb, ms);
        return { cancel: () => clearTimeout(id) };
      },
    };
    this.mockTransportInstance = options.mockTransport
      ? new MockTransport(
          undefined,
          import.meta.env.DEV || import.meta.env.MODE === "e2e"
            ? Object.values(
                import.meta.glob<{ read: number; write: number }>(
                  "../../../../../plugins/**/tests/fixtures/holding-functions.json",
                  { eager: true, import: "default" },
                ),
              )
            : [],
          import.meta.env.DEV || import.meta.env.MODE === "e2e"
            ? Object.values(
                import.meta.glob<{ request: number[]; response: number[] }[]>(
                  "../../../../../plugins/**/tests/fixtures/rtu-exchanges.json",
                  { eager: true, import: "default" },
                ),
              ).flat()
            : [],
        )
      : null;
    if (this.mockTransportInstance !== null) {
      // dev-only E2E 钩子：连接前即可预置/断言模拟设备寄存器。
      installMockHooks(this.mockTransportInstance);
    }
    this.autoSave = new AutoSaveCoordinator(options.repository, {
      debounceMs: 500,
      now: this.clock.now,
      schedule: this.clock.schedule,
    });
    this.autoSave.onStatusChange((status) => {
      for (const listener of this.saveListeners) listener(status);
    });
    // 插件持久化：注入存储端口时装配协调器；启动由 startPlugins()
    // 显式执行（先加载已安装插件的执行面再带 runtime 注册）。
    this.pluginPersistence =
      options.pluginStore !== undefined
        ? new PluginPersistenceCoordinator(this.pluginRegistry, options.pluginStore, {
            // 保存失败不得静默：持久化失败会让已安装插件在刷新后消失。
            onError: (error) =>
              this.appendPluginMessage("errors.pluginStoreError", pluginStoreErrorDetail(error)),
          })
        : null;
    this.pluginStore = options.pluginStore ?? null;
    this.pluginRegistry.subscribe((event) => {
      if (event.type === "unregistered") this.cancelPluginLoad(event.pluginId);
    });
    this.resolveAddressTransform = options.resolveAddressTransform ?? null;
    this.getDataTypeResolver = options.getDataTypeResolver ?? null;
    this.yieldToMainThread = options.yieldToMainThread ?? defaultYieldToMainThread;
    // codec 注册表：插件 activate 填充；connect 按活动表协议路由。
    this.codecRegistry = options.codecRegistry ?? null;
    this.messageStore.subscribe((message) => {
      for (const listener of this.messageListeners) listener(message);
    });
    this.rtu = this.createSessionHost();
  }

  private createRegistry(options: AppHostOptions) {
    const pluginSession = options.pluginSession ?? (() => this.rtu.getSession());
    return new PluginRegistry({
      simulationOnly: options.simulationOnly === true,
      commandAvailable: () => pluginSession() !== null,
      executionPlatform: (manifest) =>
        !manifest.platform.web && this.baseCapabilities.hostPlugins ? "node" : "web",
      supportsCapability: (id) => supportsPluginCapability(this.baseCapabilities, id),
      contributionRegistry: this.contributionRegistry,
      // 同进程 runtime 的插件通信面按 pluginId 绑定（插件外部化）：
      // 请求经统一调度器执行，日志携带来源插件 id。
      communicationApiFactory: (pluginId, authorization, route) =>
        createPluginCommunicationApi({
          getSession: pluginSession,
          getRoute: () =>
            route ??
            pluginSession()?.getCurrentRoute() ?? {
              unitAddress: this.currentSlaveAddress,
              protocol: "rtu",
            },
          pluginId,
          authorization,
        }),
      // 同步贡献注册面：插件 activate 经 ctx.registries 注册同步能力。
      ...(options.syncRegistries !== undefined ? { syncRegistries: options.syncRegistries } : {}),
    });
  }

  private createSessionHost() {
    return new RtuSessionHost({
      clock: this.clock,
      events: {
        onLog: (event) => {
          this.commLogStore.appendFromEvent(event);
          for (const listener of this.commLogListeners) listener(event);
        },
        onStateChange: (state) => {
          // 设备拔出（interrupted）策略由 RtuSessionHost 内部处理（停止轮询/追踪 + 消息）。
          for (const listener of this.connectionListeners) listener(state);
        },
        onPollResult: (event) => {
          for (const listener of this.pollResultListeners) listener(event);
        },
        onTraceSample: (sample) => {
          for (const listener of this.traceListeners) listener(sample);
        },
        onMessage: (message) => {
          // 主机侧消息（如设备拔出）进入 messageStore，经订阅转发到 messageListeners。
          this.messageStore.append(message);
        },
      },
      ...(this.resolveAddressTransform !== null
        ? { resolveAddressTransform: this.resolveAddressTransform }
        : {}),
      ...(this.getDataTypeResolver !== null
        ? { getDataTypeResolver: this.getDataTypeResolver }
        : {}),
    });
  }

  /** 插件相关应用消息（启动期错误经 messageStore 上报，UI 顶部提示）。 */
  protected appendPluginMessage(messageKey: string, detail: string): void {
    this.messageStore.append({
      timestamp: this.clock.now(),
      level: "error",
      messageKey,
      params: { detail },
      detail,
    });
  }

  /** 插件隔离运行时：Web Worker 加载 entry；通信面按插件 id 绑定。 */
  protected createRemoteRuntime(entrySource: string): PluginRemoteRuntime {
    return createWebPluginRemoteRuntime(entrySource, createUnavailableCommunicationApi);
  }

  protected replacingWorkspace = false;

  protected abstract cancelPluginLoad(pluginId: string): void;
}
