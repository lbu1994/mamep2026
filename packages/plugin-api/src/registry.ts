/**
 * 插件注册表：用户手动安装的清单/可执行插件，支持启用/禁用、贡献点注册与错误隔离。
 * 平台能力过滤：浏览器不接受 node-only 插件；加载错误不阻止应用启动。
 * 来源标记：builtin=随应用构建的内置插件（不持久化），
 * installed=用户经安装入口注册的插件（持久化 manifest + 启用状态）。
 * 可执行化扩展：register 校验兼容性（apiVersion 精确匹配）、
 * 经贡献点注册表登记 contributes（逐点错误隔离）、可选内置同进程 runtime 激活
 * （activate/deactivate + PLUGIN_HOOK_FAILED 错误隔离，贡献随状态过滤）。
 */
import {
  createMamepError,
  DEFAULT_ADDRESS_LAYOUT,
  contributionId,
  validPluginUnitCount,
  isBuiltinDataType,
  fail,
  ok,
  type RegisterSheet,
  type RequestRoute,
  type Result,
} from "@mamep2026/domain";
import {
  toolRequestSchema,
  toolReplySchema,
  toolsContributionSchema,
  type ToolDefinition,
  type ToolRequest,
  type ToolReply,
} from "./tools";
import {
  hasCommunicationPermission,
  pluginPermissionDenied,
  type PluginAuthorization,
} from "./authorization";
import {
  PLUGIN_RUNTIME_LIMITS,
  withPluginDeadline,
  isPluginMessageWithinBudget,
} from "./runtime-limits";
import {
  declarations,
  resolvePayload,
  transformProtocol,
  ownedCodec,
} from "./declarations";
import type { PluginIntegrity } from "./plugin-package";
import type { PluginApproval } from "./plugin-approval";
import type { UnsupportedStoredPlugin } from "./plugin-store";
import {
  hostPluginSnapshotSchema,
  type HostPluginSnapshot,
  type HostPluginState,
} from "./host-plugin-state";
import {
  COMMAND_CONTRIBUTION_SCHEMA,
  MENU_CONTRIBUTION_SCHEMA,
  type PluginCommand,
} from "./builtin-contribution-points";
import { pluginManifestSchema, type PluginManifest } from "./manifest";
import {
  checkCompatibility,
  incompatibleError,
  type CompatibilityResult,
} from "./compatibility";
import { validatePermissions, type PermissionId } from "./permissions";
import {
  ContributionPointRegistry,
  type Contribution,
  type ContributionPointId,
} from "./contributions";
import {
  PLUGIN_STORE_SCHEMA_VERSION,
  type PluginExecutionMode,
  type PluginStoreData,
  type PluginStoreSnapshot,
} from "./plugin-store";
import {
  PLUGIN_HOOK_FAILED,
  type PluginContext,
  type SyncContributionContext,
  type PluginLifecycleState,
  type PluginRemoteRuntime,
  type PluginRuntime,
  type PluginSyncRegistries,
  type PluginRegisteredCodec,
  type PluginHostSyncRegistries,
} from "./lifecycle";
import {
  createUnavailableCommunicationApi,
  type PluginCommunicationApi,
} from "./plugin-communication-api";

function messageKeyForPlugin(manifest: PluginManifest, key: string): string {
  return manifest.translations &&
    Object.hasOwn(manifest.translations["en-US"], key)
    ? `plugin-${encodeURIComponent(manifest.id)}:${key}`
    : key;
}

/** Resolve plugin-owned text only within its owner's language bundle. Existing host keys stay usable. */
function localizeContribution(
  value: unknown,
  manifest: PluginManifest,
): unknown {
  if (Array.isArray(value))
    return value.map((item) => localizeContribution(item, manifest));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([field, item]) => {
      if (field === "titleKey" && typeof item === "string") {
        return [field, messageKeyForPlugin(manifest, item)];
      }
      return [field, localizeContribution(item, manifest)];
    }),
  );
}

/** 插件来源：builtin=内置（随应用构建，不持久化）；installed=用户安装（持久化）。 */
export type PluginSource = "builtin" | "installed";

export interface PluginLoadError {
  pluginId: string | null;
  errorCode: string;
  message: string;
}

/** Compare diagnostics without depending on array identity (avoids redundant renders). */
function sameUnsupportedStoredPlugins(
  a: readonly UnsupportedStoredPlugin[],
  b: readonly UnsupportedStoredPlugin[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      item.pluginId === other.pluginId &&
      item.index === other.index &&
      item.errorCode === other.errorCode &&
      item.message === other.message
    );
  });
}

export type PluginRegistryEvent =
  | { type: "host-state-changed" }
  | { type: "unsupported-plugins-changed" }
  | { type: "registered"; pluginId: string }
  | { type: "enabled-changed"; pluginId: string; enabled: boolean }
  | { type: "lifecycle-changed"; pluginId: string; state: PluginLifecycleState }
  | { type: "unregistered"; pluginId: string };

/** 卸载错误码。 */
export const PLUGIN_NOT_FOUND = "PLUGIN_NOT_FOUND";
export const PLUGIN_BUILTIN_NOT_REMOVABLE = "PLUGIN_BUILTIN_NOT_REMOVABLE";
/** 工具栏动作错误码（插件外部化）：插件未声明/无法处理该动作。 */
export const PLUGIN_ACTION_NOT_HANDLED = "PLUGIN_ACTION_NOT_HANDLED";

export interface PluginRegistryOptions {
  /** 贡献点注册表：未提供则跳过 contributes 校验与聚合。 */
  contributionRegistry?: ContributionPointRegistry;
  /** 插件通信面：未提供则使用「无会话」兜底（返回能力错误）。 */
  communicationApi?: PluginCommunicationApi;
  /**
   * 按插件 id 动态构造通信面（插件外部化）：同进程 runtime 的 ctx.communication
   * 按 pluginId 绑定，经统一调度器记录来源插件；优先于 communicationApi。
   */
  communicationApiFactory?: (
    pluginId: string,
    authorization: PluginAuthorization,
    route?: RequestRoute,
  ) => PluginCommunicationApi;
  /**
   * 同步贡献注册面：插件 `activate(ctx)` 经 `ctx.registries` 注册
   * codec/dataType/addressTransform。未提供则用「不可用」兜底（注册返回能力错误）。
   */
  syncRegistries?: PluginHostSyncRegistries;
  executionPlatform?:
    "web" | "node" | ((manifest: PluginManifest) => "web" | "node");
  commandAvailable?: () => boolean;
  supportsCapability?: (id: string) => boolean;
}

/** 同步注册面不可用时的兜底（未注入注册表的宿主 / 测试）。 */
export function createUnavailableSyncRegistries(): PluginHostSyncRegistries &
  PluginSyncRegistries {
  const unavailable = () =>
    fail(
      createMamepError({
        code: "PLUGIN_SYNC_REGISTRY_UNAVAILABLE",
        category: "capability",
        userMessageKey: "errors.pluginRuntimeNotAvailable",
        technicalMessage:
          "plugin sync registries are not available on this host",
      }),
    );
  return {
    protocol: {
      registerPdu: unavailable,
      registerFrame: unavailable,
      list: () => [],
    },
    codec: { register: unavailable, list: () => [] },
    createCodecScope: () => ({
      register: unavailable,
      list: () => [],
      dispose: () => {},
    }),
    dataType: {
      remove: () => {},
      register: unavailable,
      get: () => undefined,
      list: () => [],
    },
    addressTransform: {
      remove: () => {},
      register: unavailable,
      get: () => undefined,
      list: () => [],
    },
    addressAlias: {
      remove: () => {},
      register: unavailable,
      get: () => undefined,
      list: () => [],
    },
  };
}

interface RegisteredPlugin {
  /** 随注册实例失效，避免每个工具事件和表格渲染重复解析清单。 */
  commands: readonly PluginCommand[];
  tools: readonly ToolDefinition[];
  declared: ReturnType<typeof declarations>;
  manifest: PluginManifest;
  enabled: boolean;
  source: PluginSource;
  runtime: PluginRuntime | undefined;
  /** 隔离线程运行时：installed 第三方插件 entry 在此执行。 */
  remoteRuntime: PluginRemoteRuntime | undefined;
  /** 单文件 JS 插件源码（installed 可执行插件持久化用；纯清单插件为 null）。 */
  entrySource: string | null;
  integrity: PluginIntegrity | undefined;
  /** 执行模式：随快照持久化，重启后据此重建执行面；无执行面时为 undefined。 */
  executionMode: PluginExecutionMode | undefined;
  lifecycleState: PluginLifecycleState;
  approval: PluginApproval | undefined;
  grantedPermissions: readonly PermissionId[];
  generation: object;
  syncRegistries?: PluginSyncRegistries;
  registeredIds?: {
    tables: Set<string>;
    protocols: Set<string>;
    dataTypes: Set<string>;
    transforms: Set<string>;
    addressAliases: Set<string>;
  };
  publishRegistrations?: () => void;
  revokeListeners: Set<() => void>;
  stopping?: Promise<void>;
  disposing?: Promise<void>;
  activation?: Promise<void>;
}

export class PluginRegistry {
  private readonly plugins = new Map<string, RegisteredPlugin>();
  private readonly loadErrors: PluginLoadError[] = [];
  /** 持久化中无法解析的插件记录：由宿主在恢复失败时写入，供 UI 展示清理入口。 */
  private unsupportedStoredPlugins: readonly UnsupportedStoredPlugin[] = [];
  private readonly listeners = new Set<(event: PluginRegistryEvent) => void>();
  private readonly contributionRegistry: ContributionPointRegistry | undefined;
  private readonly communicationApi: PluginCommunicationApi;
  /** 按插件 id 动态通信面工厂（插件外部化）：优先于 communicationApi。 */
  private readonly communicationApiFactory: PluginRegistryOptions["communicationApiFactory"];
  /** 同步贡献注册面：注入到插件 `ctx.registries`。 */
  private readonly syncRegistries: PluginHostSyncRegistries;
  /** 变更版本号（注册/启停/生命周期变化时自增）：UI 消费方响应式订阅用。 */
  private version = 0;
  private disposed = false;
  private checkHostSheet?: (
    owner: string,
    generation: number,
    sheet: RegisterSheet,
  ) => Promise<boolean | null>;
  private readonly checkedSheets = new WeakMap<
    RegisterSheet,
    { generation: number; verdict: boolean | null }
  >();

  private hostSnapshot: HostPluginSnapshot | null = null;
  private hostQueryError: HostPluginSnapshot["error"] = null;
  private requireHostContributions = false;
  private readonly pendingHostPlugins = new Set<string>();
  private readonly cleanupTasks = new Set<Promise<void>>();

  private readonly options: PluginRegistryOptions;
  constructor(options: PluginRegistryOptions = {}) {
    this.options = options;
    this.contributionRegistry = options.contributionRegistry;
    this.communicationApi =
      options.communicationApi ?? createUnavailableCommunicationApi();
    this.communicationApiFactory = options.communicationApiFactory;
    this.syncRegistries =
      options.syncRegistries ?? createUnavailableSyncRegistries();
  }

  checkExecutionSupport(manifest: PluginManifest): Result<void> {
    const setting = this.options.executionPlatform;
    const platform =
      typeof setting === "function" ? setting(manifest) : setting;
    if (
      (platform && !manifest.platform[platform]) ||
      manifest.requiredCapabilities.some(
        (id) => this.options.supportsCapability?.(id) === false,
      )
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

  register(
    input: unknown,
    options?: {
      source?: PluginSource;
      enabled?: boolean;
      approval?: PluginApproval;
      approvedPermissions?: readonly PermissionId[];
      runtime?: PluginRuntime;
      /** 隔离线程运行时：installed 插件 entry 在 Worker/worker_threads 执行。 */
      remoteRuntime?: PluginRemoteRuntime;
      /** 单文件 JS 插件源码（随快照持久化，重启后重新创建运行时）。 */
      entrySource?: string;
      integrity?: PluginIntegrity;
      /** 执行模式：缺省按提供的运行时推断（runtime → same-process / remoteRuntime → isolated）。 */
      executionMode?: PluginExecutionMode;
    },
  ): Result<PluginManifest> {
    if (this.disposed)
      return fail(pluginPermissionDenied("plugin registry disposed"));
    const enabled = options?.enabled ?? true;
    const source = options?.source ?? "installed";
    const runtime = options?.runtime;
    const remoteRuntime = options?.remoteRuntime;
    const entrySource = options?.entrySource ?? null;
    const executionMode: PluginExecutionMode | undefined =
      options?.executionMode ??
      (runtime !== undefined
        ? "same-process"
        : remoteRuntime !== undefined
          ? "isolated"
          : undefined);

    const validated = pluginManifestSchema.safeParse(input);
    if (!validated.success) {
      const error: PluginLoadError = {
        pluginId: null,
        errorCode: "PLUGIN_MANIFEST_INVALID",
        message: validated.error.message,
      };
      this.loadErrors.push(error);
      return fail(
        createMamepError({
          code: "PLUGIN_MANIFEST_INVALID",
          category: "plugin",
          userMessageKey: "errors.pluginManifestInvalid",
          technicalMessage: validated.error.message,
        }),
      );
    }
    const manifest = validated.data;

    const support = this.checkExecutionSupport(manifest);
    if (!support.ok) {
      this.loadErrors.push({
        pluginId: manifest.id,
        errorCode: support.error.code,
        message: support.error.technicalMessage ?? support.error.code,
      });
      return support;
    }

    if (this.plugins.has(manifest.id)) {
      const error: PluginLoadError = {
        pluginId: manifest.id,
        errorCode: "PLUGIN_ALREADY_REGISTERED",
        message: `plugin ${manifest.id} is already registered`,
      };
      this.loadErrors.push(error);
      return fail(
        createMamepError({
          code: "PLUGIN_ALREADY_REGISTERED",
          category: "plugin",
          userMessageKey: "errors.pluginAlreadyRegistered",
          technicalMessage: `plugin ${manifest.id} is already registered`,
        }),
      );
    }

    // 注册前校验当前插件 API。
    const compat: CompatibilityResult = checkCompatibility(manifest.apiVersion);
    if (compat.verdict === "forbidden") {
      this.loadErrors.push({
        pluginId: manifest.id,
        errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
        message: compat.reason ?? "incompatible plugin apiVersion",
      });
      return fail(incompatibleError(manifest.id, compat.reason ?? "unknown"));
    }

    // 权限防御（manifest schema 已枚举校验，此处显式校验未知权限拒绝路径）。
    const permissionResult: Result<PermissionId[]> = validatePermissions(
      manifest.permissions,
    );
    if (!permissionResult.ok) {
      this.loadErrors.push({
        pluginId: manifest.id,
        errorCode: "PLUGIN_PERMISSION_DENIED",
        message: "permissions contain unknown ids",
      });
      return fail(permissionResult.error);
    }

    // runtime 允许 builtin 同进程（最小执行面）与 installed（用户安装时
    // 显式授权「同进程执行」，用于贡献 codec/dataType/addressTransform 等同步能力）。
    // remoteRuntime（隔离执行）仅限 installed 来源；builtin 直接用同进程 runtime。
    if (remoteRuntime !== undefined && source !== "installed") {
      const error: PluginLoadError = {
        pluginId: manifest.id,
        errorCode: PLUGIN_HOOK_FAILED,
        message: `remoteRuntime is only allowed for installed plugins (${manifest.id})`,
      };
      this.loadErrors.push(error);
      return fail(
        createMamepError({
          code: PLUGIN_HOOK_FAILED,
          category: "plugin",
          userMessageKey: "errors.pluginRuntimeNotAvailable",
          technicalMessage: `remoteRuntime is only allowed for installed plugins (${manifest.id})`,
        }),
      );
    }

    const commands =
      COMMAND_CONTRIBUTION_SCHEMA.safeParse(manifest.contributes.commands)
        .data ?? [];
    const menus = MENU_CONTRIBUTION_SCHEMA.safeParse(
      manifest.contributes.menus,
    ).data;
    const validMenus = menus?.filter((menu) => {
      if (commands.some((cmd) => cmd.id === menu.command)) return true;
      this.loadErrors.push({
        pluginId: manifest.id,
        errorCode: "PLUGIN_CONTRIBUTION_INVALID",
        message: `Missing command: ${menu.command}`,
      });
      return false;
    });
    const contributions = validMenus
      ? { ...manifest.contributes, menus: validMenus }
      : manifest.contributes;
    const declared = declarations(manifest);
    for (const table of declared.tables) {
      if (!declared.protocols.some((p) => p.protocolId === table.protocolId))
        this.loadErrors.push({
          pluginId: manifest.id,
          errorCode: "PLUGIN_CONTRIBUTION_INVALID",
          message: `Missing protocol: ${table.protocolId}`,
        });
    }
    // 贡献点登记：逐点校验，未知点/坏 payload 记错误但不阻断注册。
    if (this.contributionRegistry) {
      const contribErrors = this.contributionRegistry.addContributions(
        manifest.id,
        manifest.translations
          ? Object.fromEntries(
              Object.entries(contributions).map(([point, payload]) => [
                point,
                localizeContribution(payload, manifest),
              ]),
            )
          : contributions,
        resolvePayload,
      );
      for (const e of contribErrors) {
        this.loadErrors.push({
          pluginId: e.pluginId,
          errorCode: e.errorCode,
          message: e.message,
        });
      }
      this.contributionRegistry.setContributionsActive(manifest.id, enabled);
    }

    this.plugins.set(manifest.id, {
      manifest,
      commands,
      declared,
      tools:
        manifest.contributes.tools === undefined
          ? []
          : (toolsContributionSchema.safeParse(manifest.contributes.tools)
              .data ?? []),
      enabled,
      approval: options?.approval,
      integrity: options?.integrity,
      grantedPermissions: [...(options?.approvedPermissions ?? [])].filter(
        (permission) => manifest.permissions.includes(permission),
      ),
      generation: {},
      revokeListeners: new Set(),
      source,
      runtime,
      remoteRuntime,
      entrySource,
      executionMode,
      lifecycleState:
        runtime !== undefined || remoteRuntime !== undefined
          ? "active"
          : "registered",
    });
    if (enabled && runtime !== undefined) {
      this.activatePlugin(manifest.id);
    } else if (enabled && remoteRuntime !== undefined) {
      void this.activateRemotePlugin(manifest.id);
    } else if (!enabled && remoteRuntime !== undefined) {
      const plugin = this.plugins.get(manifest.id);
      if (plugin !== undefined) {
        plugin.lifecycleState = "deactivated";
        void this.stopRuntime(manifest.id, plugin);
      }
    }
    this.emit({ type: "registered", pluginId: manifest.id });
    return ok(manifest);
  }

  /**
   * 卸载插件：仅 installed 来源可卸载（builtin 随应用构建、不可卸载）。
   * 流程：deactivate runtime（异常 → PLUGIN_HOOK_FAILED 错误隔离，仍继续卸载）→
   * 回收贡献点（removePluginContributions）→ 从注册表删除 → emit unregistered。
   * 未注册 → PLUGIN_NOT_FOUND；builtin → PLUGIN_BUILTIN_NOT_REMOVABLE。
   */
  unregister(pluginId: string): Result<void> {
    const plugin = this.plugins.get(pluginId);
    if (plugin === undefined) {
      return fail(
        createMamepError({
          code: PLUGIN_NOT_FOUND,
          category: "plugin",
          userMessageKey: "errors.pluginNotFound",
          technicalMessage: `plugin ${pluginId} is not registered`,
        }),
      );
    }
    if (plugin.source !== "installed") {
      return fail(
        createMamepError({
          code: PLUGIN_BUILTIN_NOT_REMOVABLE,
          category: "plugin",
          userMessageKey: "errors.pluginBuiltinNotRemovable",
          technicalMessage: `builtin plugin ${pluginId} cannot be uninstalled`,
        }),
      );
    }
    this.revoke(plugin);
    plugin.enabled = false;
    void this.stopRuntime(pluginId, plugin);
    this.contributionRegistry?.removePluginContributions(pluginId);
    this.plugins.delete(pluginId);
    this.emit({ type: "unregistered", pluginId });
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
  /** Check current approval rather than trusting a manifest permission string. */
  canUseToolFiles(pluginId: string): boolean {
    const plugin = this.plugins.get(pluginId);
    return (
      plugin?.enabled === true &&
      plugin.lifecycleState === "active" &&
      plugin.grantedPermissions.includes("file-read")
    );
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

  /** Saving is a user action and requires a separate approved file permission. */
  canExportToolFiles(pluginId: string): boolean {
    const plugin = this.plugins.get(pluginId);
    return (
      plugin?.enabled === true &&
      plugin.lifecycleState === "active" &&
      plugin.grantedPermissions.includes("file-write")
    );
  }

  /** A request belongs to one active registration; replaced instances cannot return values. */
  async invokeTool(pluginId: string, request: ToolRequest): Promise<ToolReply> {
    const plugin = this.plugins.get(pluginId);
    const generation = plugin?.generation;
    await plugin?.activation;
    const runtime = plugin?.remoteRuntime ?? plugin?.runtime;
    if (!isPluginMessageWithinBudget(request))
      throw new Error("Tool request exceeds the message budget.");
    const parsed = toolRequestSchema.safeParse(request);
    if (
      !parsed.success ||
      !plugin?.enabled ||
      plugin.lifecycleState !== "active" ||
      !plugin.grantedPermissions.includes("ui-contribution") ||
      runtime?.handleToolRequest === undefined
    )
      throw new Error("Tool is unavailable or not authorized.");
    if (
      "source" in request &&
      request.source === "file" &&
      !this.canUseToolFiles(pluginId)
    )
      throw new Error("File access is not authorized.");
    const tool = plugin.tools.find((item) => item.id === request.toolId);
    if (!tool) throw new Error("Unknown tool.");
    const panel = tool.mode === "interactive" ? tool.panel : undefined;
    if (
      (tool.mode === "form" && request.event === "receive") ||
      (tool.mode !== "form" &&
        (request.event === "chunk" ||
          (request.event === "start" &&
            (request.actionId !== undefined ||
              request.source !== undefined)))) ||
      (tool.mode !== "device" && ["query", "export"].includes(request.event))
    )
      throw new Error("Unsupported tool event.");
    if (request.event === "export" && !this.canExportToolFiles(pluginId))
      throw new Error("File export is not authorized.");
    const controls =
      tool.mode === "device"
        ? []
        : tool.sections.flatMap((section) => section.controls);
    if (
      request.event === "start" &&
      request.actionId !== undefined &&
      !controls.some(
        (c) =>
          c.type === "actions" &&
          c.buttons.some(
            (b) =>
              b.action.type === "run" &&
              b.action.id === request.actionId &&
              b.action.input?.type === request.source,
          ),
      )
    )
      throw new Error("Unknown tool action.");
    const validFields = (values?: Record<string, string | boolean>) =>
      Object.entries(values ?? {}).every(([id, value]) =>
        tool.fields.some(
          (field) =>
            field.id === id &&
            typeof field.initial === typeof value &&
            (field.type !== "select" ||
              field.options?.some((option) => option.value === value)),
        ),
      );
    if (
      ("values" in request && !validFields(request.values)) ||
      (request.event === "change" &&
        request.changedField !== undefined &&
        !tool.fields.some((f) => f.id === request.changedField))
    )
      throw new Error("Invalid tool fields.");
    if ((request.event === "tick" || request.event === "input") && !panel)
      throw new Error("Interactive input requires a declared panel.");
    if (tool.mode !== "form" && !this.canUseDeviceTool(pluginId))
      throw new Error("Device panel access is not authorized.");
    if (
      request.event === "input" &&
      request.keys.some(
        (key) => !panel?.buttons.some((button) => button.id === key),
      )
    )
      throw new Error("Unknown panel key.");
    if (
      this.plugins.get(pluginId) !== plugin ||
      plugin.generation !== generation
    )
      throw new Error("Tool request was revoked.");
    const reply = await withPluginDeadline(
      () => runtime.handleToolRequest?.(parsed.data),
      PLUGIN_RUNTIME_LIMITS.requestTimeoutMs,
      "tool request",
    );
    if (
      this.plugins.get(pluginId) !== plugin ||
      plugin.generation !== generation ||
      !plugin.enabled
    )
      throw new Error("Tool request was revoked.");
    if (!isPluginMessageWithinBudget(reply))
      throw new Error("Tool response exceeds the message budget.");
    const checked = toolReplySchema.safeParse(reply);
    if (!checked.success) throw new Error("Invalid tool response.");
    const result = checked.data;
    if (
      !validFields(result.values) ||
      Object.keys(result.outputs ?? {}).some(
        (id) => !controls.some((c) => c.type === "output" && c.id === id),
      ) ||
      (result.exchange !== undefined &&
        (tool.mode === "form" ||
          result.complete === true ||
          !["start", "receive", "tick", "cancel"].includes(request.event))) ||
      (result.result !== undefined && request.event !== "query") ||
      (result.artifact !== undefined && request.event !== "export") ||
      (result.inputReady !== undefined && !panel) ||
      (result.error !== undefined && Object.keys(result).length > 1)
    )
      throw new Error("Invalid tool response for event.");
    if (
      checked.data.indicators &&
      (!panel ||
        Object.keys(checked.data.indicators).some(
          (id) => !panel.indicators.some((indicator) => indicator.id === id),
        ))
    )
      throw new Error("Indicator state does not match the panel declaration.");
    if (checked.data.pixelFrame !== undefined) {
      const display = controls.find(
        (control) => control.type === "pixelDisplay",
      );
      if (
        display?.type !== "pixelDisplay" ||
        display.width !== checked.data.pixelFrame.width ||
        display.height !== checked.data.pixelFrame.height
      )
        throw new Error("Pixel frame does not match the declared display.");
    }
    return checked.data;
  }
  private command(pluginId: string, id: string, sheetType?: string) {
    const plugin = this.plugins.get(pluginId);
    if (
      this.options.commandAvailable?.() === false ||
      !plugin?.enabled ||
      plugin.lifecycleState !== "active" ||
      !plugin.runtime?.executeCommand
    )
      return;
    return plugin.commands.find(
      (command) =>
        command.id === id &&
        (command.scope === "device" ||
          (sheetType !== undefined &&
            command.targetTableTypes.includes(sheetType))),
    );
  }

  canExecuteCommand(pluginId: string, id: string, sheetType?: string): boolean {
    const command = this.command(pluginId, id, sheetType);
    return (
      !!command &&
      hasCommunicationPermission(
        this.plugins.get(pluginId)?.grantedPermissions ?? [],
        command.operation,
      )
    );
  }

  /**
   * 执行插件工具栏动作（插件外部化）：委托相应插件同进程 runtime 的
   * executeCommand（经 PluginCommunicationApi 走统一调度器）。未注册/无 handler/
   * 已禁用 → PLUGIN_ACTION_NOT_HANDLED 能力错误（UI 层置灰，不会到这里）。
   */
  async executeCommand(
    pluginId: string,
    actionId: string,
    invocation?: { sheetType?: string; route?: RequestRoute },
  ): Promise<Result<void>> {
    const plugin = this.plugins.get(pluginId);
    const command = this.command(pluginId, actionId, invocation?.sheetType);
    if (
      !command ||
      plugin?.runtime?.executeCommand === undefined ||
      !plugin.enabled ||
      plugin.lifecycleState === "failed"
    ) {
      return fail(
        createMamepError({
          code: PLUGIN_ACTION_NOT_HANDLED,
          category: "plugin",
          userMessageKey: "errors.pluginActionNotHandled",
          technicalMessage: `plugin ${pluginId} does not handle toolbar action ${actionId}`,
        }),
      );
    }
    const generation = plugin.generation;
    if (
      !hasCommunicationPermission(plugin.grantedPermissions, command.operation)
    )
      return fail(pluginPermissionDenied("Command permission not granted"));
    const access = this.createAccess(
      pluginId,
      command.operation === "write",
      invocation?.route,
    );
    const ctx = { pluginId, communication: access.api };
    try {
      const execute = plugin.runtime.executeCommand.bind(plugin.runtime);
      const result = await withPluginDeadline(
        () => execute(actionId, ctx),
        PLUGIN_RUNTIME_LIMITS.requestTimeoutMs,
        "command",
      );
      if (
        this.plugins.get(pluginId) !== plugin ||
        plugin.generation !== generation
      )
        return fail(
          pluginPermissionDenied(
            "Plugin was changed while its action was running.",
          ),
        );
      if (!result) return ok(undefined);
      return result.ok
        ? result
        : fail({
            ...result.error,
            userMessageKey: messageKeyForPlugin(
              plugin.manifest,
              result.error.userMessageKey,
            ),
          });
    } catch (err) {
      if (
        this.plugins.get(pluginId) === plugin &&
        plugin.generation === generation
      )
        this.handleHookFailure(pluginId, err);
      return fail(
        createMamepError({
          code: PLUGIN_HOOK_FAILED,
          category: "plugin",
          userMessageKey: "errors.pluginRuntimeNotAvailable",
          technicalMessage: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      access.close();
    }
  }

  setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    const plugin = this.plugins.get(pluginId);
    if (this.disposed || plugin === undefined || plugin.enabled === enabled)
      return plugin?.stopping ?? Promise.resolve();
    if (
      enabled &&
      plugin.remoteRuntime !== undefined &&
      (plugin.stopping || plugin.disposing)
    ) {
      this.handleHookFailure(
        pluginId,
        new Error("plugin must be reloaded before activation"),
      );
      return Promise.resolve();
    }
    this.revoke(plugin);
    plugin.enabled = enabled;
    this.contributionRegistry?.setContributionsActive(pluginId, enabled);
    if (plugin.runtime !== undefined) {
      if (enabled) {
        if (plugin.stopping !== undefined) {
          const generation = plugin.generation;
          this.contributionRegistry?.setContributionsActive(pluginId, false);
          void plugin.stopping.then(() => {
            if (
              this.plugins.get(pluginId) !== plugin ||
              plugin.generation !== generation ||
              !plugin.enabled
            )
              return;
            delete plugin.stopping;
            delete plugin.disposing;
            plugin.lifecycleState = "active";
            this.contributionRegistry?.setContributionsActive(pluginId, true);
            this.activatePlugin(pluginId);
            this.emit({
              type: "lifecycle-changed",
              pluginId,
              state: plugin.lifecycleState,
            });
          });
        } else {
          plugin.lifecycleState = "active";
          this.activatePlugin(pluginId);
        }
      } else {
        plugin.lifecycleState = "deactivated";
        void this.stopRuntime(pluginId, plugin);
      }
    } else if (plugin.remoteRuntime !== undefined) {
      if (enabled) {
        plugin.lifecycleState = "active";
        void this.activateRemotePlugin(pluginId);
      } else {
        plugin.lifecycleState = "deactivated";
        void this.stopRuntime(pluginId, plugin);
      }
    }
    this.emit({ type: "enabled-changed", pluginId, enabled });
    return plugin.stopping ?? Promise.resolve();
  }

  /** Never infer incompatibility from a missing runtime, failed registration or stale host snapshot. */
  configureStoredSheetCheck(
    check: (
      owner: string,
      generation: number,
      sheet: RegisterSheet,
    ) => Promise<boolean | null>,
  ): void {
    this.checkHostSheet = check;
  }

  checkLocalStoredSheet(
    owner: string,
    sheet: RegisterSheet,
    clone: (value: RegisterSheet) => RegisterSheet,
  ): boolean | null {
    const plugin = this.plugins.get(owner);
    if (
      sheet.type.split(":")[0] !== owner ||
      !plugin?.enabled ||
      plugin.lifecycleState !== "active"
    )
      return null;
    const check = plugin.runtime?.acceptsStoredSheet;
    if (!check) return true;
    try {
      const result = check(clone(sheet));
      return typeof result === "boolean" ? result : null;
    } catch {
      return null;
    }
  }

  private hostStoredSheetStatus(
    owner: string,
    state: HostPluginState,
    sheet: RegisterSheet,
  ): boolean | null {
    if (!state.checksStoredSheets) return true;
    const cached = this.checkedSheets.get(sheet);
    if (cached?.generation === state.generation) return cached.verdict;
    if (!this.checkHostSheet) return null;
    const entry: { generation: number; verdict: boolean | null } = {
      generation: state.generation,
      verdict: null,
    };
    this.checkedSheets.set(sheet, entry);
    const current = this.captureRegistration(owner);
    void this.checkHostSheet(owner, state.generation, sheet)
      .catch(() => null)
      .then((verdict) => {
        if (
          !current() ||
          this.getHostState(owner)?.generation !== state.generation ||
          this.checkedSheets.get(sheet) !== entry
        )
          return;
        entry.verdict = verdict;
        this.emit({ type: "host-state-changed" });
      });
    return null;
  }

  storedSheetStatus(
    sheet: RegisterSheet,
    cloneSheet: (sheet: RegisterSheet) => RegisterSheet,
  ): "available" | "unavailable" | "incompatible" {
    const separator = sheet.type.indexOf(":");
    if (separator < 0) return "available";
    const owner = sheet.type.slice(0, separator);
    const plugin = this.plugins.get(owner);
    if (!plugin?.enabled) return "unavailable";
    const hostOnly =
      !plugin.manifest.platform.web && this.requireHostContributions;
    if (!hostOnly && plugin.lifecycleState !== "active") return "unavailable";
    if (
      this.requireHostContributions &&
      (this.getHostError() || this.getHostState(owner)?.stage !== "active")
    )
      return "unavailable";
    const raw = plugin.manifest.contributes.tableTypes;
    if (raw === undefined) return "incompatible";
    if (!plugin.declared.validTables) return "unavailable";
    const declared = plugin.declared.tables.find(
      (t) => t.id === sheet.type.slice(separator + 1),
    );
    if (!declared) return "incompatible";
    const storedLayout = sheet.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
    const layout = declared.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
    if (
      storedLayout.bits !== layout.bits ||
      storedLayout.stride !== layout.stride
    )
      return "unavailable";
    const available = this.getContributions<{ id: string }>("tableTypes").some(
      ({ pluginId, payload }) =>
        pluginId === owner && payload.id === declared.id,
    );
    if (!available) return "unavailable";
    const hostState = hostOnly ? this.getHostState(owner) : undefined;
    const result = hostState
      ? this.hostStoredSheetStatus(owner, hostState, sheet)
      : this.checkLocalStoredSheet(owner, sheet, cloneSheet);
    return result === false
      ? "incompatible"
      : result === true
        ? "available"
        : "unavailable";
  }

  registeredContributions(pluginId: string) {
    const ids = this.plugins.get(pluginId)?.registeredIds;
    return {
      protocolIds: [...(ids?.protocols ?? [])],
      dataTypeIds: [...(ids?.dataTypes ?? [])],
      addressTransformIds: [...(ids?.transforms ?? [])],
    };
  }

  /** 聚合某贡献点的有效贡献（禁用/激活失败的插件贡献被过滤）。 */
  getContributions<TSchema>(
    pointId: ContributionPointId,
  ): Contribution<TSchema>[] {
    const contributions =
      this.contributionRegistry?.getContributions<TSchema>(pointId) ?? [];
    if (
      !this.requireHostContributions ||
      !["protocols", "tableTypes", "addressTransforms"].includes(pointId)
    ) {
      return contributions.filter(({ pluginId, payload }) => {
        if (typeof payload !== "object" || payload === null) return true;
        const ids = this.plugins.get(pluginId)?.registeredIds;
        if (pointId === "tableTypes")
          return (
            "id" in payload &&
            typeof payload.id === "string" &&
            ids?.tables.has(payload.id)
          );
        if (pointId === "protocols")
          return (
            "protocolId" in payload &&
            typeof payload.protocolId === "string" &&
            ids?.protocols.has(payload.protocolId)
          );
        if (pointId === "dataTypes" || pointId === "addressTransforms")
          return (
            "id" in payload &&
            typeof payload.id === "string" &&
            (pointId === "dataTypes" ? ids?.dataTypes : ids?.transforms)?.has(
              payload.id,
            )
          );
        return true;
      });
    }
    return contributions.filter((contribution) => {
      if (this.pendingHostPlugins.has(contribution.pluginId)) return false;
      const state = this.getHostState(contribution.pluginId);
      if (this.getHostError() || state?.stage !== "active") return false;
      const payload: unknown = contribution.payload;
      const plugin = this.plugins.get(contribution.pluginId);
      if (
        pointId === "tableTypes" &&
        plugin?.runtime &&
        (!payload ||
          typeof payload !== "object" ||
          !("id" in payload) ||
          typeof payload.id !== "string" ||
          !plugin.registeredIds?.tables.has(payload.id))
      )
        return false;
      if (typeof payload !== "object" || payload === null) return false;
      if (pointId === "addressTransforms") {
        return (
          "id" in payload &&
          typeof payload.id === "string" &&
          state.contributions.addressTransformIds.includes(payload.id)
        );
      }
      return (
        "protocolId" in payload &&
        typeof payload.protocolId === "string" &&
        state.contributions.protocolIds.includes(payload.protocolId)
      );
    });
  }

  /** Use host results only for contributions consumed by the remote communication path. */
  configureHostContributions(required: boolean): void {
    this.requireHostContributions = required;
    this.emit({ type: "host-state-changed" });
  }

  /** Hide a changed plugin's remote contributions until its latest save completes. */
  markHostPluginPending(pluginId: string): void {
    if (this.hostSnapshot === null && !this.requireHostContributions) return;
    if (!this.plugins.has(pluginId)) {
      this.pendingHostPlugins.delete(pluginId);
      return;
    }
    if (this.pendingHostPlugins.has(pluginId)) return;
    this.pendingHostPlugins.add(pluginId);
    this.emit({ type: "host-state-changed" });
  }

  /** Release pending projections only after all queued saves and host synchronization finish. */
  completeHostPluginSync(): void {
    if (this.pendingHostPlugins.size === 0) return;
    this.pendingHostPlugins.clear();
    this.emit({ type: "host-state-changed" });
  }

  /** Validate snapshots and reject responses older than an already received event. */
  applyHostSnapshot(input: unknown): void {
    if (this.disposed) return;
    const parsed = hostPluginSnapshotSchema.safeParse(input);
    if (
      !parsed.success ||
      (this.hostSnapshot !== null &&
        parsed.data.revision <= this.hostSnapshot.revision)
    )
      return;
    this.hostSnapshot = parsed.data;
    this.hostQueryError = null;
    this.emit({ type: "host-state-changed" });
  }

  /** Match the approved content so a replaced plugin cannot inherit an older result. */
  getHostState(pluginId: string): HostPluginState | undefined {
    const plugin = this.plugins.get(pluginId);
    const state = this.hostSnapshot?.plugins.find(
      (state) =>
        state.pluginId === pluginId &&
        state.contentDigest === (plugin?.approval?.contentDigest ?? null),
    );
    if (state === undefined || !this.pendingHostPlugins.has(pluginId))
      return state;
    return {
      ...state,
      stage: "loading",
      contributions: {
        protocolIds: [],
        dataTypeIds: [],
        addressTransformIds: [],
      },
      errors: [],
    };
  }

  getHostError(): HostPluginSnapshot["error"] {
    return this.hostQueryError ?? this.hostSnapshot?.error ?? null;
  }

  /** Report bridge failures without changing the user's saved plugin enablement. */
  reportHostQueryError(error: {
    code: string;
    technicalMessage: string;
  }): void {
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

  /**
   * 持久化快照：返回全部 installed 来源插件 + 启用状态 + 执行模式；
   * builtin 插件不入库（避免重启重复注册报 PLUGIN_ALREADY_REGISTERED）。
   * 插件一律由用户手动安装。
   */
  snapshot(): PluginStoreSnapshot {
    return {
      schemaVersion: PLUGIN_STORE_SCHEMA_VERSION,
      plugins: [...this.plugins.values()]
        .filter((p) => p.source === "installed")
        .map((p) => ({
          manifest: p.manifest,
          enabled: p.enabled,
          ...(p.integrity !== undefined ? { integrity: p.integrity } : {}),
          ...(p.approval !== undefined ? { approval: p.approval } : {}),
          ...(p.entrySource !== null ? { entrySource: p.entrySource } : {}),
          ...(p.executionMode !== undefined
            ? { executionMode: p.executionMode }
            : {}),
        })),
    };
  }

  /**
   * 从持久化数据恢复：注册 stored 插件（source=installed）并应用启用状态。
   * 执行面（同进程 / 隔离）由装配方按 executionMode + entrySource 重新加载。
   */
  hydrate(data: PluginStoreData): void {
    for (const stored of data.plugins) {
      if (this.plugins.has(stored.manifest.id)) continue;
      const result = this.register(stored.manifest, {
        source: "installed",
        enabled: stored.enabled,
        ...(stored.integrity !== undefined
          ? { integrity: stored.integrity }
          : {}),
        ...(stored.approval !== undefined ? { approval: stored.approval } : {}),
        ...(stored.entrySource !== undefined && stored.entrySource !== null
          ? { entrySource: stored.entrySource }
          : {}),
        ...(stored.executionMode !== undefined
          ? { executionMode: stored.executionMode }
          : {}),
      });
      if (result.ok && stored.enabled !== this.isEnabled(stored.manifest.id)) {
        this.setEnabled(stored.manifest.id, stored.enabled);
      }
    }
  }

  /** 插件执行模式：未注册/无执行面返回 null。 */
  getExecutionMode(pluginId: string): PluginExecutionMode | null {
    return this.plugins.get(pluginId)?.executionMode ?? null;
  }

  /** 单文件 JS 插件源码：未注册/纯清单插件返回 null。 */
  getEntrySource(pluginId: string): string | null {
    return this.plugins.get(pluginId)?.entrySource ?? null;
  }

  getLoadErrors(): readonly PluginLoadError[] {
    return this.loadErrors;
  }

  /** 更新持久化中无法解析的插件记录；内容未变化时不触发订阅。 */
  setUnsupportedStoredPlugins(list: readonly UnsupportedStoredPlugin[]): void {
    if (sameUnsupportedStoredPlugins(this.unsupportedStoredPlugins, list))
      return;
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

  private activatePlugin(pluginId: string): void {
    const plugin = this.plugins.get(pluginId);
    if (plugin?.runtime === undefined) return;
    const generation = plugin.generation;
    const ctx: SyncContributionContext = {
      pluginId,
      communication: this.createAccess(pluginId, false).api,
      registries: this.registriesFor(pluginId, plugin),
    };
    try {
      plugin.lifecycleState = "registered";
      this.contributionRegistry?.setContributionsActive(pluginId, false);
      const publish = () => {
        if (
          this.plugins.get(pluginId) !== plugin ||
          plugin.generation !== generation
        )
          return;
        plugin.publishRegistrations?.();
        plugin.lifecycleState = "active";
        this.contributionRegistry?.setContributionsActive(pluginId, true);
        this.emit({ type: "lifecycle-changed", pluginId, state: "active" });
      };
      const result = plugin.runtime.activate(ctx);
      if (
        result !== undefined &&
        typeof (result as Promise<void>).catch === "function"
      ) {
        plugin.activation = withPluginDeadline(
          () => result,
          PLUGIN_RUNTIME_LIMITS.activateTimeoutMs,
          "activation",
        )
          .then(publish)
          .catch((err: unknown) => {
            if (
              this.plugins.get(pluginId) === plugin &&
              plugin.generation === generation
            )
              this.handleHookFailure(pluginId, err);
          });
      } else publish();
    } catch (err) {
      if (
        this.plugins.get(pluginId) === plugin &&
        plugin.generation === generation
      )
        this.handleHookFailure(pluginId, err);
    }
  }

  /** 隔离线程运行时激活：异步成功 → active；失败 → PLUGIN_HOOK_FAILED。 */
  private activateRemotePlugin(pluginId: string): void {
    const plugin = this.plugins.get(pluginId);
    if (plugin?.remoteRuntime === undefined) return;
    const generation = plugin.generation;
    plugin.lifecycleState = "registered";
    this.contributionRegistry?.setContributionsActive(pluginId, false);
    plugin.remoteRuntime.setInvalidationHandler?.((error) => {
      if (
        this.plugins.get(pluginId) === plugin &&
        plugin.generation === generation
      ) {
        this.handleHookFailure(
          pluginId,
          error ?? new Error("plugin runtime terminated"),
        );
      }
    });
    const ctx: PluginContext = {
      pluginId,
      communication: this.createAccess(pluginId, false).api,
    };
    plugin.activation = withPluginDeadline(
      () => plugin.remoteRuntime?.activate(ctx),
      PLUGIN_RUNTIME_LIMITS.activateTimeoutMs,
      "activation",
    )
      .then(() => {
        const current = this.plugins.get(pluginId);
        if (
          current === plugin &&
          current.generation === generation &&
          current.enabled
        ) {
          current.lifecycleState = "active";
          this.contributionRegistry?.setContributionsActive(pluginId, true);
          this.emit({
            type: "lifecycle-changed",
            pluginId,
            state: "active",
          });
        }
      })
      .catch((err: unknown) => {
        if (
          this.plugins.get(pluginId) === plugin &&
          plugin.generation === generation
        )
          this.handleHookFailure(pluginId, err);
      });
  }

  private handleHookFailure(pluginId: string, err: unknown): void {
    const plugin = this.plugins.get(pluginId);
    if (plugin === undefined) return;
    this.revoke(plugin);
    plugin.lifecycleState = "failed";
    plugin.enabled = false;
    void this.disposeRuntime(pluginId, plugin);
    this.contributionRegistry?.setContributionsActive(pluginId, false);
    this.loadErrors.push({
      pluginId,
      errorCode: PLUGIN_HOOK_FAILED,
      message: err instanceof Error ? err.message : String(err),
    });
    this.emit({ type: "lifecycle-changed", pluginId, state: "failed" });
  }

  /** Revoke access first, bound cooperative shutdown, and release even after hook failure. */
  private stopRuntime(
    pluginId: string,
    plugin: RegisteredPlugin,
  ): Promise<void> {
    if (plugin.stopping !== undefined) return plugin.stopping;
    const generation = plugin.generation;
    const runtime = plugin.remoteRuntime ?? plugin.runtime;
    if (runtime === undefined) return Promise.resolve();
    if (runtime.deactivate === undefined && runtime.dispose === undefined)
      return Promise.resolve();
    plugin.stopping = withPluginDeadline(
      () => runtime.deactivate?.(),
      PLUGIN_RUNTIME_LIMITS.deactivateTimeoutMs,
      "deactivation",
    )
      .catch((error: unknown) => {
        if (
          this.plugins.get(pluginId) === plugin &&
          plugin.generation === generation
        )
          this.handleHookFailure(pluginId, error);
        else this.recordCleanupError(pluginId, error);
      })
      .finally(() => this.disposeRuntime(pluginId, plugin));
    const stopping = plugin.stopping;
    this.cleanupTasks.add(stopping);
    void stopping.finally(() => this.cleanupTasks.delete(stopping));
    return plugin.stopping;
  }

  /** Observe disposal errors without retrying a failed disposer or affecting a replacement. */
  private disposeRuntime(
    pluginId: string,
    plugin: RegisteredPlugin,
  ): Promise<void> {
    if (plugin.disposing !== undefined) return plugin.disposing;
    const runtime = plugin.remoteRuntime ?? plugin.runtime;
    plugin.disposing = withPluginDeadline(
      () => runtime?.dispose?.(),
      PLUGIN_RUNTIME_LIMITS.deactivateTimeoutMs,
      "disposal",
    ).catch((error: unknown) => this.recordCleanupError(pluginId, error));
    return plugin.disposing;
  }

  private recordCleanupError(pluginId: string, error: unknown): void {
    this.loadErrors.push({
      pluginId,
      errorCode: PLUGIN_HOOK_FAILED,
      message: String(error),
    });
  }

  /** Bind codec registration to this activation without exposing host disposal controls. */
  private registriesFor(
    pluginId: string,
    plugin: RegisteredPlugin,
  ): PluginSyncRegistries {
    if (plugin.syncRegistries !== undefined) return plugin.syncRegistries;
    if (!this.options.syncRegistries) {
      const { codec, dataType, addressTransform, addressAlias } =
        this.syncRegistries;
      return {
        protocol: {
          registerPdu: codec.register,
          registerFrame: codec.register,
          list: codec.list,
        },
        dataType: {
          register: dataType.register,
          get: dataType.get,
          list: dataType.list,
        },
        addressTransform: {
          register: addressTransform.register,
          get: addressTransform.get,
          list: addressTransform.list,
        },
        addressAlias: {
          register: addressAlias.register,
          get: addressAlias.get,
          list: addressAlias.list,
        },
      };
    }
    const scope = this.syncRegistries.createCodecScope(pluginId);
    const declared = plugin.declared;
    const full = (id: string) => contributionId(pluginId, id);
    const denied = () =>
      fail(
        pluginPermissionDenied(
          "Contribution not declared or registration closed",
        ),
      );
    const ids = {
      tables: new Set<string>(),
      protocols: new Set<string>(),
      dataTypes: new Set<string>(),
      transforms: new Set<string>(),
      addressAliases: new Set<string>(),
    };
    plugin.registeredIds = ids;
    const host = this.syncRegistries;
    const stagedData = new Map<
      string,
      NonNullable<ReturnType<typeof host.dataType.get>>
    >();
    const stagedTransforms = new Map<
      string,
      NonNullable<ReturnType<typeof host.addressTransform.get>>
    >();
    const stagedAliases = new Map<
      string,
      NonNullable<ReturnType<typeof host.addressAlias.get>>
    >();
    const stagedProtocols = new Set<string>();
    const conflict = (id: string) =>
      fail(
        createMamepError({
          code: "PLUGIN_CONTRIBUTION_CONFLICT",
          category: "plugin",
          userMessageKey: "errors.pluginRuntimeNotAvailable",
          technicalMessage: `Contribution already registered: ${id}`,
        }),
      );
    let current = true;
    let published = false;
    const pending: Array<() => Result<void>> = [];
    const register = (publish: () => Result<void>): Result<void> => {
      if (!current)
        return fail(pluginPermissionDenied("registration was revoked"));
      if (published) return denied();
      pending.push(publish);
      return ok(undefined);
    };
    plugin.publishRegistrations = () => {
      if (!current) return;
      for (const publish of pending) {
        const result = publish();
        if (!result.ok)
          throw new Error(result.error.technicalMessage ?? result.error.code);
      }
      for (const table of declared.tables) {
        const layout = table.addressLayout;
        const defaultId = layout?.defaultDataType;
        const dependencies = [
          ...(layout?.scalarTypes?.map((o) => o.type) ?? []),
          ...(defaultId && !isBuiltinDataType(defaultId) ? [defaultId] : []),
        ];
        if (!declared.protocols.some((p) => p.protocolId === table.protocolId))
          continue;
        if (
          !ids.protocols.has(full(table.protocolId)) ||
          (table.addressAlias &&
            !ids.addressAliases.has(full(table.addressAlias.id))) ||
          dependencies.some((id) => !ids.dataTypes.has(full(id)))
        ) {
          this.loadErrors.push({
            pluginId,
            errorCode: "PLUGIN_CONTRIBUTION_INVALID",
            message: `Missing runtime dependency for table: ${table.id}`,
          });
          continue;
        }
        ids.tables.add(table.id);
      }
      published = true;
      stagedData.clear();
      stagedTransforms.clear();
      stagedAliases.clear();
      stagedProtocols.clear();
      pending.length = 0;
    };
    plugin.revokeListeners.add(() => {
      current = false;
      stagedData.clear();
      stagedTransforms.clear();
      stagedAliases.clear();
      stagedProtocols.clear();
      pending.length = 0;
      scope.dispose();
      for (const id of ids.dataTypes) host.dataType.remove(id);
      for (const id of ids.transforms) host.addressTransform.remove(id);
      for (const id of ids.addressAliases) host.addressAlias.remove(id);
    });
    const registerCodec = (
      codec: PluginRegisteredCodec,
      framing: "modbus-pdu" | "custom-frame",
    ) => {
      const extension = declared.protocols.find(
        (p) => p.protocolId === codec.protocolId,
      );
      if (!current || published || !extension) return denied();
      if (
        framing !==
          (codec.transport === "modbus" ? "modbus-pdu" : "custom-frame") ||
        (codec.transport !== "modbus" &&
          codec.transport !== "rtu" &&
          codec.transport !== "tcp") ||
        extension.framing !== framing
      ) {
        return fail(
          createMamepError({
            code: "PLUGIN_FRAMING_MISMATCH",
            category: "plugin",
            userMessageKey: "errors.pluginRuntimeNotAvailable",
            technicalMessage: "Codec framing differs from the manifest",
          }),
        );
      }
      for (const table of declared.tables.filter(
        (t) => t.protocolId === codec.protocolId,
      )) {
        const declared = table.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
        const actual = codec.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
        if (
          actual.bits !== declared.bits ||
          actual.stride !== declared.stride ||
          !!actual.containingUnit !== !!declared.containingUnit ||
          JSON.stringify(actual.scalarTypes?.map((o) => o.type)) !==
            JSON.stringify(declared.scalarTypes?.map((o) => o.type))
        ) {
          return fail(
            createMamepError({
              code: "PLUGIN_ADDRESS_LAYOUT_MISMATCH",
              category: "plugin",
              userMessageKey: "errors.pluginRuntimeNotAvailable",
              technicalMessage: "Table and codec address layouts must match",
            }),
          );
        }
      }
      const bound = ownedCodec(pluginId, codec);
      if (!published && current) {
        if (
          stagedProtocols.has(bound.protocolId) ||
          scope.list().includes(bound.protocolId) ||
          ["rtu", "tcp"].includes(codec.protocolId)
        )
          return conflict(codec.protocolId);
        stagedProtocols.add(bound.protocolId);
      }
      return register(() => {
        const result = scope.register(bound);
        if (result.ok) ids.protocols.add(bound.protocolId);
        return result;
      });
    };
    plugin.syncRegistries = {
      protocol: {
        registerPdu: (codec) => registerCodec(codec, "modbus-pdu"),
        registerFrame: (codec) => registerCodec(codec, "custom-frame"),
        list: () => [...new Set([...scope.list(), ...stagedProtocols])],
      },
      dataType: {
        register: (local, handlers) => {
          if (
            !current ||
            published ||
            !declared.dataTypes.has(local) ||
            !validPluginUnitCount(handlers.unitCount)
          )
            return denied();
          const id = full(local);
          if (!published && current) {
            if (host.dataType.get(id) || stagedData.has(id))
              return conflict(id);
            stagedData.set(id, handlers);
          }
          return register(() => {
            const result = host.dataType.register(id, handlers);
            if (result.ok) ids.dataTypes.add(id);
            return result;
          });
        },
        get: (id) => stagedData.get(id) ?? host.dataType.get(id),
        list: () => [...host.dataType.list(), ...stagedData.keys()],
      },
      addressTransform: {
        register: (input) => {
          if (
            !current ||
            published ||
            !declared.transforms.some(
              (t) => t.id === input.id && t.protocol === input.protocol,
            )
          )
            return denied();
          const transform = {
            ...input,
            id: full(input.id),
            protocol: transformProtocol(pluginId, input.protocol),
          };
          if (!published && current) {
            if (
              host.addressTransform.get(transform.id) ||
              stagedTransforms.has(transform.id)
            )
              return conflict(transform.id);
            stagedTransforms.set(transform.id, { ...transform, pluginId });
          }
          return register(() => {
            const result = host.addressTransform.register({
              ...transform,
              pluginId,
            });
            if (result.ok) ids.transforms.add(transform.id);
            return result;
          });
        },
        get: (id) => stagedTransforms.get(id) ?? host.addressTransform.get(id),
        list: () => [
          ...host.addressTransform.list(),
          ...stagedTransforms.values(),
        ],
      },
      addressAlias: {
        register: (local, handlers) => {
          if (!current || published || !declared.aliases.has(local))
            return denied();
          const id = full(local);
          if (!published && current) {
            if (host.addressAlias.get(id) || stagedAliases.has(id))
              return conflict(id);
            stagedAliases.set(id, handlers);
          }
          return register(() => {
            const result = host.addressAlias.register(id, handlers);
            if (result.ok) ids.addressAliases.add(id);
            return result;
          });
        },
        get: (id) => stagedAliases.get(id) ?? host.addressAlias.get(id),
        list: () => [...host.addressAlias.list(), ...stagedAliases.keys()],
      },
    };
    return plugin.syncRegistries;
  }

  /** Revoke every retained API before lifecycle hooks can run. */
  private revoke(plugin: RegisteredPlugin): void {
    plugin.generation = {};
    delete plugin.syncRegistries;
    delete plugin.registeredIds;
    delete plugin.publishRegistrations;
    for (const listener of [...plugin.revokeListeners]) listener();
    plugin.revokeListeners.clear();
  }

  /** Bind access to one registration and one generation; commands get a bounded write scope. */
  private createAccess(
    pluginId: string,
    allowWrite: boolean,
    route?: RequestRoute,
  ) {
    const plugin = this.plugins.get(pluginId);
    const generation = plugin?.generation;
    let closed = false;
    const listeners = new Set<() => void>();
    const authorization: PluginAuthorization = {
      check: (operation) => {
        if (
          closed ||
          plugin === undefined ||
          this.plugins.get(pluginId) !== plugin ||
          plugin.generation !== generation ||
          !plugin.enabled ||
          plugin.lifecycleState === "failed" ||
          (operation === "write" && !allowWrite) ||
          !hasCommunicationPermission(plugin.grantedPermissions, operation)
        ) {
          return fail(
            pluginPermissionDenied(
              `plugin ${pluginId}: ${operation} is not authorized`,
            ),
          );
        }
        return ok(undefined);
      },
      onRevoke: (listener) => {
        listeners.add(listener);
        plugin?.revokeListeners.add(listener);
        return () => {
          listeners.delete(listener);
          plugin?.revokeListeners.delete(listener);
        };
      },
    };
    const backend =
      (route === undefined
        ? this.communicationApiFactory?.(pluginId, authorization)
        : this.communicationApiFactory?.(pluginId, authorization, route)) ??
      this.communicationApi;
    const api: PluginCommunicationApi = {
      readRegisters: async (request) => {
        const allowed = authorization.check("read");
        if (!allowed.ok) return allowed;
        const result = await backend.readRegisters(request);
        const current = authorization.check("read");
        return current.ok ? result : current;
      },
      writeRegisters: async (request) => {
        const allowed = authorization.check("write");
        if (!allowed.ok) return allowed;
        const result = await backend.writeRegisters(request);
        const current = authorization.check("write");
        return current.ok ? result : current;
      },
    };
    return {
      api,
      close: () => {
        closed = true;
        for (const listener of [...listeners]) listener();
        for (const listener of listeners)
          plugin?.revokeListeners.delete(listener);
        listeners.clear();
      },
    };
  }

  /** Release installed runtimes and revoke retained APIs on host shutdown. */
  async dispose(): Promise<void> {
    this.disposed = true;
    const stops: Promise<void>[] = [];
    for (const plugin of this.plugins.values()) {
      this.revoke(plugin);
      plugin.enabled = false;
    }
    for (const [id, plugin] of this.plugins) {
      this.contributionRegistry?.removePluginContributions(id);
      stops.push(this.stopRuntime(id, plugin));
    }
    this.plugins.clear();
    this.listeners.clear();
    await Promise.all([...stops, ...this.cleanupTasks]);
  }

  private emit(event: PluginRegistryEvent): void {
    this.version += 1;
    for (const listener of this.listeners) listener(event);
  }
}
