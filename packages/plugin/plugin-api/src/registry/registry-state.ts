import { createMamepError, fail, ok, type RegisterSheet, type Result } from "@mamep2026/domain";
import type { PluginResource } from "../resources/resources";
import type { UnsupportedStoredPlugin } from "../persistence/plugin-store";
import { type HostPluginSnapshot } from "../runtime/host-plugin-state";
import { type PluginManifest } from "../manifest/manifest";
import { ContributionPointRegistry } from "../contributions/contributions";
import { type PluginExecutionMode } from "../persistence/plugin-store";
import {
  type PluginLifecycleState,
  type PluginRuntime,
  type PluginHostSyncRegistries,
} from "../runtime/lifecycle";
import {
  createUnavailableCommunicationApi,
  type PluginCommunicationApi,
} from "../communication/plugin-communication-api";
import {
  type PluginSource,
  type PluginLoadError,
  sameUnsupportedStoredPlugins,
  type PluginRegistryEvent,
  type PluginRegistryOptions,
  createUnavailableSyncRegistries,
  type RegisteredPlugin,
} from "./registry-types";

import {
  generationSchema,
  generatedWords,
  type SimulationGenerationRequest,
} from "../runtime/simulation";
import { withPluginDeadline } from "../runtime/runtime-limits";

export abstract class RegistryState {
  protected readonly simulationOnly: boolean;
  async generateSimulationData(
    pluginId: string,
    id: string,
    input: SimulationGenerationRequest,
  ) {
    const plugin = this.plugins.get(pluginId);
    const runtime = plugin?.remoteRuntime ?? plugin?.runtime;
    if (
      !this.simulationOnly ||
      !plugin?.enabled ||
      plugin.lifecycleState !== "active" ||
      !runtime?.generate ||
      !this.contributionRegistry
        ?.getContributions<{ id: string }>("simulationGenerators")
        .some((c) => c.pluginId === pluginId && c.payload.id === id)
    )
      throw Error("Simulation generator unavailable");
    const current = this.captureRegistration(pluginId);
    const req = generationSchema.parse(input);
    const generate = runtime.generate.bind(runtime);
    const result = await withPluginDeadline(
      () => generate(id, { ...req }),
      1000,
      "generator",
    );
    if (!current()) throw Error("Simulation generator revoked");
    const values = generatedWords.parse(result);
    if (
      values.length !== req.quantity ||
      (!req.tableType.endsWith("register") && values.some((v) => v > 1))
    )
      throw Error("Invalid simulation values");
    return values;
  }
  protected readonly plugins = new Map<string, RegisteredPlugin>();

  protected readonly loadErrors: PluginLoadError[] = [];

  /** 持久化中无法解析的插件记录：由宿主在恢复失败时写入，供 UI 展示清理入口。 */
  private unsupportedStoredPlugins: readonly UnsupportedStoredPlugin[] = [];

  protected readonly listeners = new Set<(event: PluginRegistryEvent) => void>();

  protected readonly contributionRegistry: ContributionPointRegistry | undefined;

  protected readonly communicationApi: PluginCommunicationApi;

  /** 按插件 id 动态通信面工厂（插件外部化）：优先于 communicationApi。 */
  protected readonly communicationApiFactory: PluginRegistryOptions["communicationApiFactory"];

  /** 同步贡献注册面：注入到插件 `ctx.registries`。 */
  protected readonly syncRegistries: PluginHostSyncRegistries;

  /** 变更版本号（注册/启停/生命周期变化时自增）：UI 消费方响应式订阅用。 */
  private version = 0;

  protected disposed = false;

  protected checkHostSheet?: (
    owner: string,
    generation: number,
    sheet: RegisterSheet,
  ) => Promise<boolean | null>;

  protected readonly checkedSheets = new WeakMap<
    RegisterSheet,
    { generation: number; verdict: boolean | null }
  >();

  protected hostSnapshot: HostPluginSnapshot | null = null;

  protected hostQueryError: HostPluginSnapshot["error"] = null;

  protected requireHostContributions = false;

  protected readonly pendingHostPlugins = new Set<string>();

  protected readonly cleanupTasks = new Set<Promise<void>>();

  protected readonly options: PluginRegistryOptions;

  constructor(options: PluginRegistryOptions = {}) {
    this.simulationOnly = options.simulationOnly === true;
    this.options = options;
    this.contributionRegistry = options.contributionRegistry;
    this.communicationApi = options.communicationApi ?? createUnavailableCommunicationApi();
    this.communicationApiFactory = options.communicationApiFactory;
    this.syncRegistries = options.syncRegistries ?? createUnavailableSyncRegistries();
  }

  checkExecutionSupport(manifest: PluginManifest): Result<void> {
    const setting = this.options.executionPlatform;
    const platform = typeof setting === "function" ? setting(manifest) : setting;
    if (
      (platform && !manifest.platform[platform]) ||
      manifest.requiredCapabilities.some((id) => this.options.supportsCapability?.(id) === false)
    ) {
      return fail(
        createMamepError({
          code: "PLUGIN_PLATFORM_UNSUPPORTED",
          category: "capability",
          userMessageKey: "errors.pluginPlatformUnsupported",
          technicalMessage: `plugin ${manifest.id} is unsupported on this execution host`,
        }),
      );
    }
    return ok(undefined);
  }

  list(): PluginManifest[] {
    return [...this.plugins.values()].map((p) => p.manifest);
  }

  /** 某插件生命周期状态；未注册返回 null。 */
  getLifecycleState(pluginId: string): PluginLifecycleState | null {
    return this.plugins.get(pluginId)?.lifecycleState ?? null;
  }

  isEnabled(pluginId: string): boolean {
    return this.plugins.get(pluginId)?.enabled ?? false;
  }

  /** Capture one registration and activation generation for asynchronous host work. */
  captureRegistration(pluginId: string): () => boolean {
    const plugin = this.plugins.get(pluginId);
    const generation = plugin?.generation;
    return () =>
      plugin !== undefined &&
      this.plugins.get(pluginId) === plugin &&
      plugin.generation === generation;
  }

  /** 插件来源：未注册返回 null。 */
  getSource(pluginId: string): PluginSource | null {
    return this.plugins.get(pluginId)?.source ?? null;
  }

  /** 插件同进程 runtime（插件外部化）：未注册/无 runtime 返回 undefined。 */
  getRuntime(pluginId: string): PluginRuntime | undefined {
    return this.plugins.get(pluginId)?.runtime;
  }

  /** Device tools may submit opaque commands only after explicit installation consent. */
  canUseDeviceTool(pluginId: string): boolean {
    const plugin = this.plugins.get(pluginId);
    return (
      plugin?.enabled === true &&
      plugin.lifecycleState === "active" &&
      ["ui-contribution", "communication", "device-write"].every((permission) =>
        plugin.grantedPermissions.some((granted) => granted === permission),
      )
    );
  }

  getHostError(): HostPluginSnapshot["error"] {
    return this.hostQueryError ?? this.hostSnapshot?.error ?? null;
  }

  /** Report bridge failures without changing the user's saved plugin enablement. */
  reportHostQueryError(error: { code: string; technicalMessage: string }): void {
    if (this.disposed) return;
    this.hostQueryError = {
      code: error.code,
      technicalMessage: error.technicalMessage,
    };
    this.emit({ type: "host-state-changed" });
  }

  /** Wait for this registration's activation, including a rejected or timed-out hook. */
  async waitForActivation(pluginId: string): Promise<void> {
    await this.plugins.get(pluginId)?.activation;
  }

  /** 插件执行模式：未注册/无执行面返回 null。 */
  getExecutionMode(pluginId: string): PluginExecutionMode | null {
    return this.plugins.get(pluginId)?.executionMode ?? null;
  }

  /** 插件资源：未注册/纯清单插件返回 null。 */
  getResources(pluginId: string): PluginResource[] | null {
    return this.plugins.get(pluginId)?.resources ?? null;
  }

  getLoadErrors(): readonly PluginLoadError[] {
    return this.loadErrors;
  }

  /** 更新持久化中无法解析的插件记录；内容未变化时不触发订阅。 */
  setUnsupportedStoredPlugins(list: readonly UnsupportedStoredPlugin[]): void {
    if (sameUnsupportedStoredPlugins(this.unsupportedStoredPlugins, list)) return;
    this.unsupportedStoredPlugins = list.map((item) => ({ ...item }));
    this.emit({ type: "unsupported-plugins-changed" });
  }

  getUnsupportedStoredPlugins(): readonly UnsupportedStoredPlugin[] {
    return this.unsupportedStoredPlugins;
  }

  /** 注册表变更版本号：每次 emit 自增，UI 消费方作为 useSyncExternalStore 快照。 */
  getVersion(): number {
    return this.version;
  }

  subscribe(listener: (event: PluginRegistryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  protected emit(event: PluginRegistryEvent): void {
    this.version += 1;
    for (const listener of this.listeners) listener(event);
  }
}
