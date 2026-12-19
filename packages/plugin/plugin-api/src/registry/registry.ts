/**
 * Register contributions for user-installed plugins. Filter them by platform
 * and activation state so one failed plugin does not prevent startup.
 */
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";
import type { PluginResource } from "../resources/resources";
import { pluginPermissionDenied } from "../permissions/authorization";
import { declarations, resolvePayload } from "../contracts/declarations";
import type { PluginIntegrity } from "../manifest/plugin-package";
import type { PluginApproval } from "../permissions/plugin-approval";
import {
  COMMAND_CONTRIBUTION_SCHEMA,
  MENU_CONTRIBUTION_SCHEMA,
} from "../contributions/builtin-contribution-points";
import { pluginManifestSchema, type PluginManifest } from "../manifest/manifest";
import {
  checkCompatibility,
  incompatibleError,
  type CompatibilityResult,
} from "../manifest/compatibility";
import { validatePermissions, type PermissionId } from "../permissions/permissions";
import { type PluginExecutionMode, type PluginStoreData } from "../persistence/plugin-store";
import {
  PLUGIN_HOOK_FAILED,
  type PluginRemoteRuntime,
  type PluginRuntime,
} from "../runtime/lifecycle";
import {
  messageKeyForPlugin,
  type PluginSource,
  type PluginLoadError,
  PLUGIN_NOT_FOUND,
  PLUGIN_BUILTIN_NOT_REMOVABLE,
} from "./registry-types";
import { PluginLifecycle } from "./plugin-lifecycle";
export {
  type PluginSource,
  type PluginLoadError,
  type PluginRegistryEvent,
  PLUGIN_NOT_FOUND,
  PLUGIN_BUILTIN_NOT_REMOVABLE,
  PLUGIN_ACTION_NOT_HANDLED,
  type PluginRegistryOptions,
  createUnavailableSyncRegistries,
} from "./registry-types";

/** Resolve plugin-owned text only within its owner's language bundle. Existing host keys stay usable. */
function localizeContribution(value: unknown, manifest: PluginManifest): unknown {
  if (Array.isArray(value)) return value.map((item) => localizeContribution(item, manifest));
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

export class PluginRegistry extends PluginLifecycle {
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
      /** 插件资源（随快照持久化，重启后重新创建运行时）。 */
      resources?: PluginResource[];
      integrity?: PluginIntegrity;
      /** 执行模式：缺省按提供的运行时推断（runtime → same-process / remoteRuntime → isolated）。 */
      executionMode?: PluginExecutionMode;
    },
  ): Result<PluginManifest> {
    if (this.disposed) return fail(pluginPermissionDenied("plugin registry disposed"));
    const enabled = options?.enabled ?? true;
    const source = options?.source ?? "installed";
    const runtime = options?.runtime;
    const remoteRuntime = options?.remoteRuntime;
    const resources = options?.resources ?? null;
    const executionMode: PluginExecutionMode | undefined =
      options?.executionMode ??
      (runtime !== undefined
        ? "same-process"
        : remoteRuntime !== undefined
          ? "isolated"
          : undefined);

    const validated = this.validateRegistration(input, source, remoteRuntime);
    if (!validated.ok) return validated;
    const manifest = validated.value;
    const { commands, declared } = this.registerContributions(manifest, enabled);
    this.plugins.set(manifest.id, {
      manifest,
      commands,
      declared,
      enabled,
      approval: options?.approval,
      integrity: options?.integrity,
      grantedPermissions: [...(options?.approvedPermissions ?? [])].filter((permission) =>
        manifest.permissions.includes(permission),
      ),
      generation: {},
      revokeListeners: new Set(),
      source,
      runtime,
      remoteRuntime,
      resources,
      executionMode,
      lifecycleState:
        runtime !== undefined ||
        remoteRuntime !== undefined ||
        (resources && options?.approval && enabled)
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

  private validateRegistration(
    input: unknown,
    source: PluginSource,
    remoteRuntime: PluginRemoteRuntime | undefined,
  ): Result<PluginManifest> {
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
    const permissionResult: Result<PermissionId[]> = validatePermissions(manifest.permissions);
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
    return ok(manifest);
  }

  private registerContributions(manifest: PluginManifest, enabled: boolean) {
    const commands =
      COMMAND_CONTRIBUTION_SCHEMA.safeParse(manifest.contributes.commands).data ?? [];
    const menus = MENU_CONTRIBUTION_SCHEMA.safeParse(manifest.contributes.menus).data;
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
    return { commands, declared };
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

  setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    const plugin = this.plugins.get(pluginId);
    if (this.disposed || plugin === undefined || plugin.enabled === enabled)
      return plugin?.stopping ?? Promise.resolve();
    if (enabled && plugin.remoteRuntime !== undefined && (plugin.stopping || plugin.disposing)) {
      this.handleHookFailure(pluginId, new Error("plugin must be reloaded before activation"));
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

  /**
   * 从持久化数据恢复：注册 stored 插件（source=installed）并应用启用状态。
   * 执行面（同进程 / 隔离）由装配方按 executionMode + resources 重新加载。
   */
  hydrate(data: PluginStoreData): void {
    for (const stored of data.plugins) {
      if (this.plugins.has(stored.manifest.id)) continue;
      const result = this.register(stored.manifest, {
        source: "installed",
        enabled: stored.enabled,
        ...(stored.integrity !== undefined ? { integrity: stored.integrity } : {}),
        ...(stored.approval !== undefined ? { approval: stored.approval } : {}),
        ...(stored.resources !== undefined && stored.resources !== null
          ? { resources: stored.resources }
          : {}),
        ...(stored.executionMode !== undefined ? { executionMode: stored.executionMode } : {}),
      });
      if (result.ok && stored.enabled !== this.isEnabled(stored.manifest.id)) {
        this.setEnabled(stored.manifest.id, stored.enabled);
      }
    }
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
}
