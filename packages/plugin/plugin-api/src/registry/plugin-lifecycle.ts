import { createMamepError, fail, ok, type RequestRoute, type Result } from "@mamep2026/domain";
import {
  hasCommunicationPermission,
  pluginPermissionDenied,
  type PluginAuthorization,
} from "../permissions/authorization";
import { PLUGIN_RUNTIME_LIMITS, withPluginDeadline } from "../runtime/runtime-limits";
import {
  PLUGIN_HOOK_FAILED,
  type PluginContext,
  type SyncContributionContext,
  type PluginSyncRegistries,
} from "../runtime/lifecycle";
import { type PluginCommunicationApi } from "../communication/plugin-communication-api";
import {
  messageKeyForPlugin,
  PLUGIN_ACTION_NOT_HANDLED,
  type RegisteredPlugin,
} from "./registry-types";
import {
  createRegistrationScope,
  bindRegistrationLifetime,
  createScopedRegistries,
} from "./registration-scope";
import { HostContributions } from "./host-contributions";

export abstract class PluginLifecycle extends HostContributions {
  pageAccess(pluginId: string) {
    const plugin = this.plugins.get(pluginId);
    if (
      !plugin?.enabled ||
      !plugin.approval ||
      !plugin.resources ||
      plugin.lifecycleState !== "active" ||
      !plugin.grantedPermissions.includes("ui-contribution")
    )
      return null;
    return {
      manifest: plugin.manifest,
      resources: plugin.resources,
      permissions: plugin.grantedPermissions,
      current: this.captureRegistration(pluginId),
      communication: (route?: RequestRoute) => this.createAccess(pluginId, true, route),
    };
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
          (sheetType !== undefined && command.targetTableTypes.includes(sheetType))),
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
    if (!hasCommunicationPermission(plugin.grantedPermissions, command.operation))
      return fail(pluginPermissionDenied("Command permission not granted"));
    const access = this.createAccess(pluginId, command.operation === "write", invocation?.route);
    const ctx = { pluginId, communication: access.api };
    try {
      const execute = plugin.runtime.executeCommand.bind(plugin.runtime);
      const result = await withPluginDeadline(
        () => execute(actionId, ctx),
        PLUGIN_RUNTIME_LIMITS.requestTimeoutMs,
        "command",
      );
      if (this.plugins.get(pluginId) !== plugin || plugin.generation !== generation)
        return fail(pluginPermissionDenied("Plugin was changed while its action was running."));
      if (!result) return ok(undefined);
      return result.ok
        ? result
        : fail({
            ...result.error,
            userMessageKey: messageKeyForPlugin(plugin.manifest, result.error.userMessageKey),
          });
    } catch (err) {
      if (this.plugins.get(pluginId) === plugin && plugin.generation === generation)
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

  protected activatePlugin(pluginId: string): void {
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
        if (this.plugins.get(pluginId) !== plugin || plugin.generation !== generation) return;
        plugin.publishRegistrations?.();
        plugin.lifecycleState = "active";
        this.contributionRegistry?.setContributionsActive(pluginId, true);
        this.emit({ type: "lifecycle-changed", pluginId, state: "active" });
      };
      const result = plugin.runtime.activate(ctx);
      if (result !== undefined && typeof (result as Promise<void>).catch === "function") {
        plugin.activation = withPluginDeadline(
          () => result,
          PLUGIN_RUNTIME_LIMITS.activateTimeoutMs,
          "activation",
        )
          .then(publish)
          .catch((err: unknown) => {
            if (this.plugins.get(pluginId) === plugin && plugin.generation === generation)
              this.handleHookFailure(pluginId, err);
          });
      } else publish();
    } catch (err) {
      if (this.plugins.get(pluginId) === plugin && plugin.generation === generation)
        this.handleHookFailure(pluginId, err);
    }
  }

  /** 隔离线程运行时激活：异步成功 → active；失败 → PLUGIN_HOOK_FAILED。 */
  protected activateRemotePlugin(pluginId: string): void {
    const plugin = this.plugins.get(pluginId);
    if (plugin?.remoteRuntime === undefined) return;
    const generation = plugin.generation;
    plugin.lifecycleState = "registered";
    this.contributionRegistry?.setContributionsActive(pluginId, false);
    plugin.remoteRuntime.setInvalidationHandler?.((error) => {
      if (this.plugins.get(pluginId) === plugin && plugin.generation === generation) {
        this.handleHookFailure(pluginId, error ?? new Error("plugin runtime terminated"));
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
        if (current === plugin && current.generation === generation && current.enabled) {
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
        if (this.plugins.get(pluginId) === plugin && plugin.generation === generation)
          this.handleHookFailure(pluginId, err);
      });
  }

  protected handleHookFailure(pluginId: string, err: unknown): void {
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
  protected stopRuntime(pluginId: string, plugin: RegisteredPlugin): Promise<void> {
    if (plugin.stopping !== undefined) return plugin.stopping;
    const generation = plugin.generation;
    const runtime = plugin.remoteRuntime ?? plugin.runtime;
    if (runtime === undefined) return Promise.resolve();
    if (runtime.deactivate === undefined && runtime.dispose === undefined) return Promise.resolve();
    plugin.stopping = withPluginDeadline(
      () => runtime.deactivate?.(),
      PLUGIN_RUNTIME_LIMITS.deactivateTimeoutMs,
      "deactivation",
    )
      .catch((error: unknown) => {
        if (this.plugins.get(pluginId) === plugin && plugin.generation === generation)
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
  private disposeRuntime(pluginId: string, plugin: RegisteredPlugin): Promise<void> {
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
  private registriesFor(pluginId: string, plugin: RegisteredPlugin): PluginSyncRegistries {
    if (plugin.syncRegistries !== undefined) return plugin.syncRegistries;
    if (!this.options.syncRegistries) {
      const { codec, dataType, addressTransform, addressAlias } = this.syncRegistries;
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
    const context = createRegistrationScope(pluginId, plugin, this.syncRegistries);
    bindRegistrationLifetime(context, plugin, this.loadErrors);
    plugin.syncRegistries = createScopedRegistries(context);
    return plugin.syncRegistries;
  }

  /** Revoke every retained API before lifecycle hooks can run. */
  protected revoke(plugin: RegisteredPlugin): void {
    plugin.generation = {};
    delete plugin.syncRegistries;
    delete plugin.registeredIds;
    delete plugin.publishRegistrations;
    for (const listener of [...plugin.revokeListeners]) listener();
    plugin.revokeListeners.clear();
  }

  /** Bind access to one registration and one generation; commands get a bounded write scope. */
  private createAccess(pluginId: string, allowWrite: boolean, route?: RequestRoute) {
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
          return fail(pluginPermissionDenied(`plugin ${pluginId}: ${operation} is not authorized`));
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
        : this.communicationApiFactory?.(pluginId, authorization, route)) ?? this.communicationApi;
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
        for (const listener of listeners) plugin?.revokeListeners.delete(listener);
        listeners.clear();
      },
    };
  }
}
