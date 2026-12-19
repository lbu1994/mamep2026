import {
  deviceTransferRequestSchema,
  type DeviceTransferRequest,
  type DeviceTransferReply,
} from "@mamep2026/plugin-api/host";
import { openBrowserBinaryFile } from "@mamep2026/platform-web";
/**
 * 浏览器 Host 装配（composition root，docs/TECH_DESIGN.md §5.1.6）。
 * 组装：会话生命周期、轮询/全表读取/Trace 协调器、日志与自动保存。
 */
import type {
  MamepError,
  PlatformCapabilities,
  PollResultEvent,
  ReadVerifySettings,
  RegisterRow,
  RequestRoute,
  Result,
  RtuConnectionProfile,
  TcpConnectionProfile,
  Workspace,
  WorkspaceRecoveryInfo,
  AddressTransform,
} from "@mamep2026/domain";
import {
  browserCapabilities,
  createEmptyWorkspace,
  createMamepError,
  defaultConfig,
  fail,
  FULL_BROWSER_COMPATIBILITY,
  ok,
  type BrowserCompatibility,
} from "@mamep2026/domain";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import { RtuSessionHost } from "@mamep2026/application";
import { createPluginCommunicationApi } from "@mamep2026/application";
import {
  createWebPluginRemoteRuntime,
  loadWebPluginEntry,
  hashPluginContent,
} from "@mamep2026/platform-web";
import type {
  TraceIdentity,
  BatchReadHandle,
  BatchReadRow,
  Clock,
  CodecRegistry,
  CommunicationLogEvent,
  CommunicationSession,
  ConnectionState,
  TransportPort,
  WriteOutcome,
} from "@mamep2026/communication";
import type { ApplicationMessage } from "@mamep2026/logging";
import {
  ApplicationMessageStore,
  CommunicationLogStore,
} from "@mamep2026/logging";
import type {
  OpenTextFileResponse,
  SaveTextFileResponse,
  SerialDeviceHandle,
  SerialPortOption,
  PlatformHost,
  PluginContributionQueryResponse,
  PluginRpcPayload,
  PluginRuntimeLoadPayload,
  PluginRuntimeUnloadPayload,
} from "@mamep2026/platform-api";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PLUGIN_RUNTIME_NOT_AVAILABLE,
  PluginPersistenceCoordinator,
  PluginRegistry,
  pluginManifestSchema,
  parsePluginJson,
  extensionSource,
  type PluginResource,
  verifyPluginIntegrity,
  pluginPackageError,
  getRequiredPluginExecution,
  runtimeFromLocalEntry,
  supportsPluginCapability,
  createPluginApproval,
  matchesPluginApproval,
  pluginApprovalContent,
  pluginPermissionDenied,
  createUnavailableCommunicationApi,
} from "@mamep2026/plugin-api/host";
import type {
  PluginIntegrity,
  PluginExecutionMode,
  PluginLocalEntry,
  PluginManifest,
  PluginRemoteRuntime,
  PluginStorePort,
  PluginHostSyncRegistries,
  StoredPlugin,
} from "@mamep2026/plugin-api/host";
import type { SaveStatus, WorkspaceRepositoryPort } from "@mamep2026/workspace";
import { AutoSaveCoordinator } from "@mamep2026/workspace";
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
  createMockScenarioRows,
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
  platformName?: "browser" | "winform" | undefined;
  /**
   * 浏览器兼容性检测输入（PRD §8.3 / §15.7）：默认从真实 window/navigator 读取；
   * 单测与 e2e 开发覆盖（?compatMiss=1）可注入。桌面端不适用。
   */
  compatibilityEnv?: CompatibilityEnv | undefined;
  platform: PlatformHost | null;
  repository: WorkspaceRepositoryPort;
  mockTransport: boolean;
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
  resolveAddressTransform?:
    ((transformId: string) => AddressTransform | null) | undefined;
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
function pluginManifestInvalidError(message: string) {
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

export class BrowserAppHost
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
  /** 基础能力：协议扩展 / 表类型由 `get capabilities()` 叠加插件贡献派生。 */
  private readonly baseCapabilities: PlatformCapabilities;
  /**
   * 平台能力矩阵（docs/TECH_DESIGN.md §7）：基础能力 + 已启用插件贡献的协议扩展/表类型。
   * 读取即派生——UI 需在插件安装/启停后重新渲染才能看到新能力
   * （app-store 的 pluginsVersion 承担响应式信号）。
   */
  get capabilities(): PlatformCapabilities {
    return deriveCapabilities(this.baseCapabilities, this.pluginRegistry);
  }
  readonly appVersion = __APP_VERSION__;
  readonly platform: "browser" | "winform";
  readonly pluginRegistry: PluginRegistry;
  loadPageRuntime() {
    return import("@mamep2026/platform-web/page-runtime");
  }
  /** 贡献点注册表：注册内置贡献点并注入 PluginRegistry 校验插件 contributes。 */
  private readonly contributionRegistry: ContributionPointRegistry;
  readonly isMockMode: boolean;
  /** 浏览器兼容性检测结果（PRD §8.3 / §15.7 / TECH_DESIGN §40.2）。 */
  readonly browserCompatibility: BrowserCompatibility;
  private readonly platformHost: PlatformHost | null;
  private readonly repository: WorkspaceRepositoryPort;
  private readonly clock: Clock;
  private readonly mockTransportInstance: MockTransport | null;
  private readonly messageStore = new ApplicationMessageStore(2000);
  private readonly commLogStore = new CommunicationLogStore(10000);
  private readonly autoSave: AutoSaveCoordinator;
  /** 插件持久化协调器：null = 未注入插件存储端口（纯内存）。 */
  private readonly pluginPersistence: PluginPersistenceCoordinator | null;
  /** 插件存储端口：null = 无手动安装能力（纯内存 / 测试）。 */
  private readonly pluginStore: PluginStorePort | null;
  /** 启动时插件存储读取失败：持久化不会启动，安装必须明确失败而不是静默丢失。 */
  private pluginStoreLoadError: MamepError | null = null;
  /** 清理不可用插件记录的进行中操作（并发点击复用同一结果）。 */
  private pluginCleanup: Promise<Result<{ removed: number }>> | null = null;
  /** codec 注册表：插件 activate 填充；connect 按活动表协议路由。 */
  private readonly codecRegistry: CodecRegistry | null;
  /** 地址变换解析：地址变换插件注册表经装配注入。 */
  private readonly resolveAddressTransform:
    ((transformId: string) => AddressTransform | null) | null;
  private readonly getDataTypeResolver: (() => DataTypeResolver) | null;
  private readonly yieldToMainThread: () => Promise<void>;
  /** RTU 会话宿主（Application 层）：会话/轮询/追踪/读写的单一编排，浏览器与 VSCode 共用。 */
  private readonly rtu: RtuSessionHost;
  /** 当前会话从站地址（每表独立）：UI 切换表/修改值时同步，连接时作为初始值。 */
  private currentSlaveAddress = 1;
  /** 当前选中端口显示标签（connect 时传给 rtu 供通信属性展示）。 */
  private portLabel: string | null = null;

  private readonly connectionListeners = new Set<
    (state: ConnectionState) => void
  >();
  private readonly commLogListeners = new Set<
    (event: CommunicationLogEvent) => void
  >();
  private readonly messageListeners = new Set<
    (message: ApplicationMessage) => void
  >();
  private readonly saveListeners = new Set<(status: SaveStatus) => void>();
  private readonly pollResultListeners = new Set<
    (event: PollResultEvent) => void
  >();
  private readonly traceListeners = new Set<
    (sample: TraceSampleEvent) => void
  >();

  private pluginPreview: {
    source: string;
    resources: PluginResource[];
    integrity: PluginIntegrity;
    manifest: PluginManifest;
    signal?: AbortSignal;
  } | null = null;
  private pendingPluginPreview: AbortController | null = null;
  private hostDisposed = false;
  private readonly loadingPluginRuntimes = new Map<
    PluginRemoteRuntime,
    string
  >();
  private readonly pluginEnableRequests = new Map<string, object>();
  private readonly releasedPluginRuntimes = new WeakMap<
    PluginRemoteRuntime,
    Promise<void>
  >();

  constructor(options: AppHostOptions) {
    this.platform = options.platformName ?? "browser";
    this.baseCapabilities = options.capabilities ?? browserCapabilities;
    this.platformHost = options.platform;
    this.repository = options.repository;
    this.isMockMode = options.mockTransport;
    // 浏览器兼容性检测（PRD §8.3 / §15.7）：mock 为 dev 模拟传输，不依赖 Web Serial，
    // 视为全部可用；否则按注入环境（默认真实 window/navigator）检测。
    this.browserCompatibility = this.isMockMode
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
    const pluginSession = options.pluginSession ?? (() => this.rtu.getSession());
    this.pluginRegistry = new PluginRegistry({
      commandAvailable: () => pluginSession() !== null,
      executionPlatform: (manifest) =>
        !manifest.platform.web && this.baseCapabilities.hostPlugins
          ? "node"
          : "web",
      supportsCapability: (id) =>
        supportsPluginCapability(this.baseCapabilities, id),
      contributionRegistry: this.contributionRegistry,
      // 同进程 runtime 的插件通信面按 pluginId 绑定（插件外部化）：
      // 请求经统一调度器执行，日志携带来源插件 id。
      communicationApiFactory: (pluginId, authorization, route) =>
        createPluginCommunicationApi({
          getSession: pluginSession,
          getRoute: () =>
            route ?? pluginSession()?.getCurrentRoute() ?? {
              unitAddress: this.currentSlaveAddress,
              protocol: "rtu",
            },
          pluginId,
          authorization,
        }),
      // 同步贡献注册面：插件 activate 经 ctx.registries 注册同步能力。
      ...(options.syncRegistries !== undefined
        ? { syncRegistries: options.syncRegistries }
        : {}),
    });
    this.pluginRegistry.subscribe(() =>
      this.rtu.getSession()?.reconcilePluginContributions(),
    );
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
        ? new PluginPersistenceCoordinator(
            this.pluginRegistry,
            options.pluginStore,
            {
              // 保存失败不得静默：持久化失败会让已安装插件在刷新后消失。
              onError: (error) =>
                this.appendPluginMessage(
                  "errors.pluginStoreError",
                  pluginStoreErrorDetail(error),
                ),
            },
          )
        : null;
    this.pluginStore = options.pluginStore ?? null;
    this.pluginRegistry.subscribe((event) => {
      if (event.type === "unregistered") this.cancelPluginLoad(event.pluginId);
    });
    this.resolveAddressTransform = options.resolveAddressTransform ?? null;
    this.getDataTypeResolver = options.getDataTypeResolver ?? null;
    this.yieldToMainThread =
      options.yieldToMainThread ?? defaultYieldToMainThread;
    // codec 注册表：插件 activate 填充；connect 按活动表协议路由。
    this.codecRegistry = options.codecRegistry ?? null;
    this.messageStore.subscribe((message) => {
      for (const listener of this.messageListeners) listener(message);
    });
    this.rtu = new RtuSessionHost({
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

  /**
   * 启动插件系统（App 装配后显式调用）：
   * 1. 从插件存储加载已安装插件（无存储端口则跳过——无手动安装能力）；
   * 2. 逐个按 `executionMode` 加载执行面（same-process = 用户授权同进程 import；
   *    isolated = Web Worker 隔离线程）后带 runtime 注册为 installed 插件，并恢复启用状态；
   *    纯清单插件直接注册（无执行面）；执行面加载失败 → 跳过该插件并记录错误（错误隔离）；
   * 3. 启动持久化协调器（订阅后续注册/启停/卸载事件）。
   */
  /** Wait until the latest plugin snapshot has been saved and synchronized by the host. */
  async flushPlugins(): Promise<Result<void>> {
    // 存储读取失败时持久化不会启动：不能让安装看起来成功后又消失。
    if (this.pluginStoreLoadError !== null)
      return fail(this.pluginStoreLoadError);
    return this.pluginPersistence?.flush() ?? ok(undefined);
  }

  async startPlugins(): Promise<void> {
    if (this.pluginStore === null || this.hostDisposed) return;
    const loaded = await this.pluginStore.load();
    if (this.hostDisposed) return;
    if (!loaded.ok) {
      this.pluginStoreLoadError = loaded.error;
      // 只诊断、不注册、不启动持久化：避免协调器启动即落盘把坏记录静默抹掉。
      const inspection = await this.pluginStore.inspectUnsupported?.();
      if (this.hostDisposed) return;
      this.pluginRegistry.setUnsupportedStoredPlugins(
        inspection?.ok ? inspection.value : [],
      );
      this.appendPluginMessage("errors.pluginStoreError", loaded.error.code);
      return;
    }
    const inspection = await this.pluginStore.inspectUnsupported?.();
    if (this.hostDisposed) return;
    this.pluginRegistry.setUnsupportedStoredPlugins(
      inspection?.ok ? inspection.value : [],
    );
    for (const stored of loaded.value.plugins) {
      // 单个 Worker/线程启动仍可能占用主线程；插件之间主动让出宏任务，
      // 避免多个插件恢复被 React 合并为一帧长任务。
      await this.yieldToMainThread();
      if (this.hostDisposed) return;
      await this.registerStoredPlugin(stored);
      if (this.hostDisposed) return;
    }
    this.pluginPersistence?.start();
  }

  /**
   * 清理解析失败的已安装插件记录，并重新加载仍可用的插件。
   * 仅在启动加载失败且诊断到不可用记录时由 UI 调用。
   */
  cleanupUnsupportedPlugins(): Promise<Result<{ removed: number }>> {
    if (this.pluginCleanup !== null) return this.pluginCleanup;
    const cleanup = this.runCleanupUnsupported();
    this.pluginCleanup = cleanup;
    void cleanup.then(
      () => {
        if (this.pluginCleanup === cleanup) this.pluginCleanup = null;
      },
      () => {
        if (this.pluginCleanup === cleanup) this.pluginCleanup = null;
      },
    );
    return cleanup;
  }

  private async runCleanupUnsupported(): Promise<
    Result<{ removed: number }>
  > {
    if (this.hostDisposed)
      return fail(pluginPermissionDenied("host disposed"));
    if (this.pluginStore?.cleanupUnsupported === undefined)
      return fail(
        createMamepError({
          code: "PLUGIN_STORE_RECOVERY_UNAVAILABLE",
          category: "plugin",
          severity: "error",
          retryable: false,
          userMessageKey: "errors.pluginStoreError",
          technicalMessage: "plugin store cleanup is unavailable",
        }),
      );
    const hadLoadError = this.pluginStoreLoadError !== null;
    const result = await this.pluginStore.cleanupUnsupported();
    if (!result.ok) return result;
    if (this.hostDisposed) return result;
    // 不清空该错误会让 flushPlugins 永久失败，清理后合法插件无法持久化。
    this.pluginStoreLoadError = null;
    this.pluginRegistry.setUnsupportedStoredPlugins([]);
    // 正常加载路径已注册插件，只有加载失败或确实删除了记录时才重新加载。
    if (hadLoadError) await this.startPlugins();
    return result;
  }

  /** Verify the JSON package and its source digest before asking for consent. */
  async previewPluginEntry(
    entrySource: string,
    executionMode: PluginExecutionMode,
    signal?: AbortSignal,
  ): Promise<Result<PluginManifest>> {
    void executionMode;
    if (this.hostDisposed) return fail(pluginPermissionDenied("host disposed"));
    this.pendingPluginPreview?.abort();
    this.pluginPreview = null;
    if (signal?.aborted)
      return fail(pluginPermissionDenied("preview cancelled"));
    const request = new AbortController();
    this.pendingPluginPreview = request;
    try {
      const parsed = parsePluginJson(entrySource);
      if (!parsed.ok) return parsed;
      const support = this.pluginRegistry.checkExecutionSupport(
        parsed.value.manifest,
      );
      if (!support.ok) return support;
      if (
        parsed.value.resources === undefined ||
        parsed.value.integrity === undefined
      )
        return fail(
          pluginPackageError("executable package requires resources"),
        );
      const verified = await verifyPluginIntegrity(
        parsed.value,
        hashPluginContent,
      );
      if (!verified.ok) return verified;
      if (this.hostDisposed || request.signal.aborted || signal?.aborted)
        return fail(pluginPermissionDenied("preview cancelled"));
      this.pluginPreview = {
        source: entrySource,
        resources: parsed.value.resources,
        integrity: parsed.value.integrity,
        manifest: parsed.value.manifest,
        ...(signal !== undefined ? { signal } : {}),
      };
      return ok(structuredClone(parsed.value.manifest));
    } finally {
      if (this.pendingPluginPreview === request)
        this.pendingPluginPreview = null;
    }
  }

  /** Bind consent to the preview; reject a mode that differs from the manifest before import. */
  async installPluginEntry(
    source: string,
    executionMode: PluginExecutionMode,
  ): Promise<Result<PluginManifest>> {
    const preview = this.pluginPreview;
    this.pluginPreview = null;
    if (
      this.hostDisposed ||
      preview === null ||
      preview.signal?.aborted ||
      preview.source !== source
    ) {
      return fail(
        pluginPermissionDenied("installation requires a matching preview"),
      );
    }
    if (executionMode !== getRequiredPluginExecution(preview.manifest)) {
      return fail(
        pluginPermissionDenied(
          "execution mode differs from plugin requirements",
        ),
      );
    }
    const { resources, integrity } = preview;
    const verified = await verifyPluginIntegrity(
      { manifest: preview.manifest, resources, integrity },
      hashPluginContent,
    );
    if (!verified.ok) return verified;
    const approval = await createPluginApproval(
      { manifest: preview.manifest, resources, executionMode, integrity },
      hashPluginContent,
    );
    if (this.hostDisposed || preview.signal?.aborted)
      return fail(pluginPermissionDenied("installation cancelled"));
    const loaded = await this.loadEntryExecutable(
      resources,
      executionMode,
      preview.manifest,
    );
    if (!loaded.ok) return loaded;
    const { manifest, localEntry, remoteRuntime } = loaded.value;
    if (
      this.hostDisposed ||
      preview.signal?.aborted ||
      pluginApprovalContent(manifest, resources, executionMode) !==
        pluginApprovalContent(preview.manifest, resources, executionMode)
    ) {
      await this.releasePluginRuntime(remoteRuntime);
      return fail(
        pluginPermissionDenied("plugin content changed after preview"),
      );
    }
    if (
      this.pluginRegistry.getSource(manifest.id) === "installed" &&
      !this.pluginRegistry.isEnabled(manifest.id)
    ) {
      this.pluginRegistry.unregister(manifest.id);
    }
    const result = this.pluginRegistry.register(manifest, {
      source: "installed",
      resources,
      integrity,
      executionMode,
      approval,
      approvedPermissions: approval.permissions,
      ...(localEntry !== undefined
        ? { runtime: runtimeFromLocalEntry(localEntry) }
        : {}),
      ...(remoteRuntime !== undefined ? { remoteRuntime } : {}),
    });
    if (!result.ok) {
      await this.releasePluginRuntime(remoteRuntime);
      return result;
    }
    // 安装确认必须以持久化成功为准：保存失败时回滚，避免“安装成功”后刷新即丢失。
    const saved = await this.flushPlugins();
    if (!saved.ok) {
      this.pluginRegistry.unregister(manifest.id);
      await this.releasePluginRuntime(remoteRuntime);
      return saved;
    }
    return result;
  }

  /** Enable a retained executable only after checking its saved approval. */
  async setPluginEnabled(
    pluginId: string,
    enabled: boolean,
  ): Promise<Result<void>> {
    if (this.hostDisposed) return fail(pluginPermissionDenied("host disposed"));
    const request = {};
    this.pluginEnableRequests.set(pluginId, request);
    if (!enabled) {
      this.cancelPluginLoad(pluginId);
      await this.pluginRegistry.setEnabled(pluginId, false);
      return ok(undefined);
    }
    const stored = this.pluginRegistry
      .snapshot()
      .plugins.find((plugin) => plugin.manifest.id === pluginId);
    const isRegistrationCurrent =
      this.pluginRegistry.captureRegistration(pluginId);
    if (stored?.resources === undefined) {
      this.pluginRegistry.setEnabled(pluginId, true);
      return ok(undefined);
    }
    const verified = await verifyPluginIntegrity(stored, hashPluginContent);
    if (!verified.ok) return verified;
    if (!(await matchesPluginApproval(stored, hashPluginContent))) {
      return fail(
        pluginPermissionDenied("plugin requires renewed installation consent"),
      );
    }
    if (this.hostDisposed) return fail(pluginPermissionDenied("host disposed"));
    const isCurrent = () =>
      this.pluginEnableRequests.get(pluginId) === request &&
      isRegistrationCurrent();
    if (!isCurrent())
      return fail(pluginPermissionDenied("enable request was revoked"));
    const registered = await this.registerStoredPlugin(
      { ...stored, enabled: true },
      isCurrent,
      true,
    );
    return registered && this.pluginRegistry.isEnabled(pluginId)
      ? ok(undefined)
      : fail(pluginPermissionDenied("plugin could not be enabled"));
  }

  /** 加载 entry 并装配执行面（不注册）；同进程 / 隔离按 executionMode 分支。 */
  private async loadEntryExecutable(
    resources: PluginResource[],
    executionMode: PluginExecutionMode,
    expectedManifest: PluginManifest,
  ): Promise<
    Result<{
      manifest: PluginManifest;
      localEntry?: PluginLocalEntry;
      remoteRuntime?: PluginRemoteRuntime;
    }>
  > {
    const pluginId = expectedManifest.id;
    const source = extensionSource(expectedManifest, resources, "web");
    if (!source && !expectedManifest.entry?.web)
      return ok({ manifest: expectedManifest });
    if (!source) return fail(pluginPackageError("Missing web extension"));
    if (!expectedManifest.platform.web && this.baseCapabilities.hostPlugins) {
      if (executionMode !== "same-process")
        return fail(
          pluginPermissionDenied(
            "This executable requires an unavailable Node isolation host.",
          ),
        );
      // The Node host verifies the approved manifest and content before importing its own entry.
      return ok({ manifest: expectedManifest });
    }
    if (executionMode === "same-process") {
      const entryResult = await loadWebPluginEntry(source);
      if (!entryResult.ok) return entryResult;
      const parsed = pluginManifestSchema.safeParse(entryResult.value.manifest);
      if (!parsed.success) {
        return fail(pluginManifestInvalidError(parsed.error.message));
      }
      return ok({ manifest: parsed.data, localEntry: entryResult.value });
    }
    const remoteRuntime = this.createRemoteRuntime(source);
    this.loadingPluginRuntimes.set(remoteRuntime, pluginId);
    let loadResult: Awaited<ReturnType<PluginRemoteRuntime["load"]>>;
    try {
      loadResult = await remoteRuntime.load();
    } finally {
      this.loadingPluginRuntimes.delete(remoteRuntime);
    }
    if (this.hostDisposed) {
      await this.releasePluginRuntime(remoteRuntime);
      return fail(pluginPermissionDenied("host disposed"));
    }
    if (!loadResult.ok) {
      void this.releasePluginRuntime(remoteRuntime);
      return loadResult;
    }
    const parsed = pluginManifestSchema.safeParse(loadResult.value);
    if (!parsed.success) {
      void this.releasePluginRuntime(remoteRuntime);
      return fail(pluginManifestInvalidError(parsed.error.message));
    }
    return ok({ manifest: parsed.data, remoteRuntime });
  }

  /** Share one release operation between cancellation and late load completion. */
  private releasePluginRuntime(
    runtime: PluginRemoteRuntime | undefined,
  ): Promise<void> {
    if (runtime === undefined) return Promise.resolve();
    const released = this.releasedPluginRuntimes.get(runtime);
    if (released !== undefined) return released;
    const disposal = runtime.dispose();
    this.releasedPluginRuntimes.set(runtime, disposal);
    return disposal;
  }

  /** Cancel unregistered loads as well as already active runtimes. */
  private cancelPluginLoad(pluginId: string): void {
    for (const [runtime, owner] of this.loadingPluginRuntimes) {
      if (owner === pluginId) void this.releasePluginRuntime(runtime);
    }
  }

  /** Restore metadata first; only enabled records with matching consent may execute. */
  private async registerStoredPlugin(
    stored: StoredPlugin,
    isCurrent = () => true,
    replace = false,
  ): Promise<boolean> {
    if (this.hostDisposed || !isCurrent()) return false;
    const support = this.pluginRegistry.checkExecutionSupport(stored.manifest);
    if (!support.ok) {
      this.appendPluginMessage(
        support.error.userMessageKey,
        support.error.technicalMessage ?? support.error.code,
      );
      return false;
    }
    const { resources, executionMode } = stored;
    if (resources === undefined) {
      this.registerStoredManifest(stored.manifest, stored.enabled);
      return this.pluginRegistry.isEnabled(stored.manifest.id);
    }
    const verified = await verifyPluginIntegrity(stored, hashPluginContent);
    const approved =
      verified.ok && (await matchesPluginApproval(stored, hashPluginContent));
    if (this.hostDisposed || !isCurrent()) return false;
    const retainDisabled = (keepApproval: boolean) => {
      if (
        this.hostDisposed ||
        !isCurrent() ||
        this.pluginRegistry.getSource(stored.manifest.id)
      )
        return;
      this.pluginRegistry.register(stored.manifest, {
        source: "installed",
        resources,
        ...(stored.integrity !== undefined
          ? { integrity: stored.integrity }
          : {}),
        enabled: false,
        ...(executionMode !== undefined ? { executionMode } : {}),
        ...(keepApproval && stored.approval !== undefined
          ? { approval: stored.approval }
          : {}),
      });
    };
    if (!stored.enabled || !approved || executionMode === undefined) {
      retainDisabled(approved);
      if (!verified.ok)
        this.appendPluginMessage(
          verified.error.userMessageKey,
          verified.error.technicalMessage ?? verified.error.code,
        );
      else if (!approved)
        this.appendPluginMessage(
          "errors.pluginPermissionDenied",
          `plugin ${stored.manifest.id} requires renewed installation consent`,
        );
      return false;
    }
    const loaded = await this.loadEntryExecutable(
      resources,
      executionMode,
      stored.manifest,
    );
    if (!loaded.ok) {
      retainDisabled(approved);
      this.appendPluginMessage("errors.pluginLoadFailed", loaded.error.code);
      return false;
    }
    const { manifest, localEntry, remoteRuntime } = loaded.value;
    if (
      this.hostDisposed ||
      !isCurrent() ||
      pluginApprovalContent(manifest, resources, executionMode) !==
        pluginApprovalContent(stored.manifest, resources, executionMode)
    ) {
      await this.releasePluginRuntime(remoteRuntime);
      retainDisabled(false);
      this.appendPluginMessage(
        "errors.pluginPermissionDenied",
        "plugin manifest changed during restore",
      );
      return false;
    }
    if (replace) this.pluginRegistry.unregister(stored.manifest.id);
    const result = this.pluginRegistry.register(manifest, {
      source: "installed",
      resources,
      executionMode,
      ...(stored.integrity !== undefined
        ? { integrity: stored.integrity }
        : {}),
      ...(stored.approval !== undefined
        ? {
            approval: stored.approval,
            approvedPermissions: stored.approval.permissions,
          }
        : {}),
      ...(localEntry !== undefined
        ? { runtime: runtimeFromLocalEntry(localEntry) }
        : {}),
      ...(remoteRuntime !== undefined ? { remoteRuntime } : {}),
    });
    if (!result.ok) await this.releasePluginRuntime(remoteRuntime);
    return result.ok;
  }

  /** 纯清单插件注册 + 恢复启用状态（无执行面，activate/deactivate 均不存在）。 */
  private registerStoredManifest(
    manifest: PluginManifest,
    enabled: boolean,
  ): void {
    const result = this.pluginRegistry.register(manifest, {
      source: "installed",
    });
    if (!result.ok) return;
    if (enabled !== this.pluginRegistry.isEnabled(manifest.id)) {
      this.pluginRegistry.setEnabled(manifest.id, enabled);
    }
  }

  /** 插件相关应用消息（启动期错误经 messageStore 上报，UI 顶部提示）。 */
  private appendPluginMessage(messageKey: string, detail: string): void {
    this.messageStore.append({
      timestamp: this.clock.now(),
      level: "error",
      messageKey,
      params: { detail },
      detail,
    });
  }

  /** 插件隔离运行时：Web Worker 加载 entry；通信面按插件 id 绑定。 */
  private createRemoteRuntime(entrySource: string): PluginRemoteRuntime {
    return createWebPluginRemoteRuntime(
      entrySource,
      createUnavailableCommunicationApi,
    );
  }

  private replacingWorkspace = false;

  async loadWorkspace(): Promise<Result<Workspace>> {
    const retryingRecovery =
      this.repository.getRecoveryInfo()?.pending === true;
    if (retryingRecovery) {
      this.replacingWorkspace = true;
      this.autoSave.discardPending();
    }
    try {
      const result = await this.repository.load();
      if (result.ok) return ok(this.seedMockDefaultSheet(result.value));
      return result;
    } finally {
      if (retryingRecovery) this.replacingWorkspace = false;
    }
  }

  async recoverWorkspace(): Promise<Result<Workspace>> {
    // Block edits queued while IPC and parsing complete, as well as the old timer.
    this.replacingWorkspace = true;
    this.autoSave.discardPending();
    try {
      const result = await this.repository.recover?.();
      if (result !== undefined) return result;
      return fail(
        createMamepError({
          code: "PERSISTENCE_RECOVERY_UNAVAILABLE",
          category: "persistence",
          severity: "error",
          retryable: false,
          userMessageKey: "errors.persistenceError",
          technicalMessage: "Recovery is unavailable",
        }),
      );
    } finally {
      this.autoSave.discardPending();
      this.replacingWorkspace = false;
    }
  }

  async exportWorkspaceRecovery(): Promise<Result<string>> {
    const result = await this.repository.exportRecovery?.();
    if (result !== undefined) return result;
    return fail(
      createMamepError({
        code: "PERSISTENCE_RECOVERY_UNAVAILABLE",
        category: "persistence",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.persistenceError",
        technicalMessage: "Recovery export is unavailable",
      }),
    );
  }

  async resetWorkspace(): Promise<Result<Workspace>> {
    this.autoSave.discardPending();
    const cleared = await this.repository.clear();
    if (!cleared.ok) return cleared;
    const fresh = this.createFreshWorkspace();
    // 立即持久化空工作区，避免刷新后残留旧数据。
    this.autoSave.scheduleSave(fresh);
    return ok(fresh);
  }

  /** mock 模式下创建预填分类寄存器的全新工作区；非 mock 返回普通空工作区。 */
  createFreshWorkspace(): Workspace {
    return this.seedMockDefaultSheet(createEmptyWorkspace());
  }

  /**
   * mock 模式下，仅当默认表仍是「未编辑的 defaultRowCount 个空行」时预填分类寄存器
   * （供 E2E/手动测试直接使用 Name/Comment 定位成功/失败场景）。
   * 已编辑、已删除行或非 mock 的工作区保持原样，不做覆盖。
   */
  private seedMockDefaultSheet(workspace: Workspace): Workspace {
    if (!this.isMockMode) return workspace;
    const sheet = workspace.sheets[0];
    if (sheet === undefined) return workspace;
    const expectedRowCount = defaultConfig.registerTable.defaultRowCount;
    if (sheet.rows.length !== expectedRowCount) return workspace;
    const pristine = sheet.rows.every(
      (row) =>
        row.name === "" &&
        row.comment === "" &&
        row.addressDraft === "" &&
        row.addressValue === null,
    );
    if (!pristine) return workspace;
    const seeded = createMockScenarioRows();
    return {
      ...workspace,
      sheets: workspace.sheets.map((s, index) =>
        index === 0
          ? {
              ...s,
              // 预填行（order 1..N）+ 保留的空白行（order N+1..defaultRowCount）。
              rows: [...seeded, ...s.rows.slice(seeded.length)],
              updatedAt: s.updatedAt,
            }
          : s,
      ),
    };
  }

  scheduleSave(workspace: Workspace): void {
    if (this.replacingWorkspace) return;
    this.autoSave.scheduleSave(workspace);
  }

  /** 立即保存当前待写快照（应用关闭/页面隐藏前调用）。 */
  async flush(): Promise<Result<void>> {
    return this.autoSave.flush();
  }

  /**
   * 应用进入/离开后台（移动端生命周期）：暂停/恢复轮询与追踪。
   * 配置（pollingTargets / activeTraces）保留在会话宿主内，回前台按原配置重启。
   */
  setBackgroundSuspended(suspended: boolean): void {
    if (suspended) {
      this.rtu.pauseBackground();
    } else {
      this.rtu.resumeBackground();
    }
  }

  /** 最近一次加载的恢复元数据（恢复提示）。 */
  getWorkspaceRecoveryInfo(): WorkspaceRecoveryInfo | null {
    return this.repository.getRecoveryInfo();
  }

  getSaveStatus(): SaveStatus {
    return this.autoSave.getStatus();
  }

  subscribeSaveStatus(listener: (status: SaveStatus) => void): () => void {
    this.saveListeners.add(listener);
    return () => this.saveListeners.delete(listener);
  }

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
        technicalMessage:
          "serial port enumeration is only supported on the Electron platform",
      }),
    );
  }

  async selectSerialPort(
    _portId?: string | null,
  ): Promise<Result<SerialDeviceHandle | null>> {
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
      const openResult = await this.platformHost.openSerialTransport(
        handle,
        profile,
      );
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
      ...(this.codecRegistry !== null
        ? { codecRegistry: this.codecRegistry }
        : {}),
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
      [...this.loadingPluginRuntimes.keys()].map((runtime) =>
        this.releasePluginRuntime(runtime),
      ),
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

  async copyTextToClipboard(text: string): Promise<Result<void>> {
    if (navigator.clipboard === undefined) {
      return fail(clipboardUnavailableError());
    }
    try {
      await navigator.clipboard.writeText(text);
      return ok(undefined);
    } catch {
      return fail(clipboardUnavailableError());
    }
  }

  async readTextFromClipboard(): Promise<Result<string | null>> {
    if (navigator.clipboard === undefined) {
      return fail(clipboardUnavailableError());
    }
    try {
      const text = await navigator.clipboard.readText();
      return ok(text === "" ? null : text);
    } catch {
      return fail(clipboardUnavailableError());
    }
  }

  // ---- 通信日志 CSV 导出（PRD §8.3 P1）：浏览器 Blob 下载 ----

  async saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>> {
    try {
      const blob = new Blob(
        [
          options.encoding === "base64"
            ? Uint8Array.from(atob(options.content), (char) =>
                char.charCodeAt(0),
              )
            : options.content,
        ],
        {
          type: options.mimeType ?? "text/csv;charset=utf-8",
        },
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = options.suggestedName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      return ok({ saved: true, filePath: null });
    } catch (cause) {
      return fail(
        createMamepError({
          code: "SAVE_TEXT_FILE_FAILED",
          category: "internal",
          userMessageKey: "panel.exportFailed",
          technicalMessage:
            cause instanceof Error ? cause.message : String(cause),
        }),
      );
    }
  }

  // ---- 工作区导入（PRD §8.3 P1）：浏览器走客户端文件选择（Upload），
  // 不走本端口；本方法按能力矩阵如实返回能力错误（UI 依 workspaceImport === "upload" 分支）。----

  openTextFile(_options?: {
    suggestedName?: string;
  }): Promise<Result<OpenTextFileResponse>> {
    return Promise.resolve(
      fail(
        createMamepError({
          code: "OPEN_TEXT_FILE_UNSUPPORTED",
          category: "capability",
          userMessageKey: "errors.workspaceImportUnsupported",
          technicalMessage:
            "browser reads workspace files via client-side file picker",
        }),
      ),
    );
  }

  // ---- 插件运行时桥：浏览器无宿主桥，如实返回能力错误；
  // 契约与穷尽守卫先行，运行时语义补齐。----

  openBinaryFile(signal: AbortSignal, droppedFile?: File) {
    return openBrowserBinaryFile(signal, droppedFile);
  }

  pluginRuntimeLoad(_payload: PluginRuntimeLoadPayload): Promise<Result<null>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }

  pluginRuntimeUnload(
    _payload: PluginRuntimeUnloadPayload,
  ): Promise<Result<null>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }

  pluginRpc(_payload: PluginRpcPayload): Promise<Result<unknown>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }

  pluginContributionQuery(_payload?: {
    pointId?: string;
  }): Promise<Result<PluginContributionQueryResponse>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }

  getConnectionState(): ConnectionState {
    return this.rtu.getConnectionState();
  }

  /** 当前会话：插件通信面经统一调度器访问；未连接返回 null。 */
  async deviceTransfer(
    input: DeviceTransferRequest,
  ): Promise<Result<DeviceTransferReply>> {
    const request = deviceTransferRequestSchema.parse(input);
    if (
      request.action !== "close" &&
      !this.pluginRegistry.canUseDeviceTool(request.pluginId)
    )
      return fail(
        pluginPermissionDenied("Device tool access is not authorized."),
      );
    const session = this.rtu.getSession();
    if (session === null)
      return fail(pluginPermissionDenied("Connect a device before reading."));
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

  subscribeConnectionState(
    listener: (state: ConnectionState) => void,
  ): () => void {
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
      timeoutMs:
        profile?.requestTimeoutMs ?? defaultConfig.rtu.requestTimeoutMs,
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

  async readRow(
    row: RegisterRow,
    route?: RequestRoute,
  ): Promise<Result<number | number[]>> {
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
    this.rtu.traceStart(
      key,
      address,
      speedMs,
      quantity,
      route ?? this.fallbackRoute(),
      identity,
    );
  }

  traceStop(key: string): void {
    this.rtu.traceStop(key);
  }

  subscribeTraceSample(
    listener: (sample: TraceSampleEvent) => void,
  ): () => void {
    this.traceListeners.add(listener);
    return () => this.traceListeners.delete(listener);
  }

  subscribeCommLog(
    listener: (event: CommunicationLogEvent) => void,
  ): () => void {
    this.commLogListeners.add(listener);
    return () => this.commLogListeners.delete(listener);
  }

  subscribeMessage(
    listener: (message: ApplicationMessage) => void,
  ): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  pushMessage(
    level: "info" | "warning" | "error",
    messageKey: string,
    detail?: string,
  ): void {
    this.messageStore.append({
      timestamp: this.clock.now(),
      level,
      messageKey,
      detail: detail ?? null,
    });
  }
}

/** 系统剪贴板不可用（无权限、非安全上下文等）时返回的结构化错误。 */
function clipboardUnavailableError() {
  return createMamepError({
    code: "CLIPBOARD_UNAVAILABLE",
    category: "capability",
    severity: "warning",
    userMessageKey: "errors.clipboardUnavailable",
    technicalMessage: "system clipboard is not available in this context",
  });
}

/** 插件运行时不可用（无执行/无宿主桥）时返回的结构化能力错误。 */
function pluginRuntimeUnavailableError() {
  return createMamepError({
    code: PLUGIN_RUNTIME_NOT_AVAILABLE,
    category: "plugin",
    userMessageKey: "errors.pluginRuntimeNotAvailable",
    technicalMessage:
      "plugin runtime is not available in this platform (Phase A)",
  });
}
