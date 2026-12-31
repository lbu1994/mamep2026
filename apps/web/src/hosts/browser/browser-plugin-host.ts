import { readDistribution } from "./device-package";
import type { Result } from "@mamep2026/domain";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import { loadWebPluginEntry, hashPluginContent } from "@mamep2026/platform-web";
import {
  pluginManifestSchema,
  isDeviceOnly,
  extensionSource,
  type PluginResource,
  verifyPluginIntegrity,
  pluginPackageError,
  getRequiredPluginExecution,
  runtimeFromLocalEntry,
  createPluginApproval,
  matchesPluginApproval,
  pluginApprovalContent,
  pluginPermissionDenied,
} from "@mamep2026/plugin-api/host";
import type {
  PluginExecutionMode,
  PluginLocalEntry,
  PluginManifest,
  PluginRemoteRuntime,
  StoredPlugin,
} from "@mamep2026/plugin-api/host";
import { pluginManifestInvalidError, BrowserEnvironment } from "./browser-environment";

export abstract class BrowserPluginHost extends BrowserEnvironment {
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
    if (this.pluginStoreLoadError !== null) return fail(this.pluginStoreLoadError);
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
      this.pluginRegistry.setUnsupportedStoredPlugins(inspection?.ok ? inspection.value : []);
      this.appendPluginMessage("errors.pluginStoreError", loaded.error.code);
      return;
    }
    const inspection = await this.pluginStore.inspectUnsupported?.();
    if (this.hostDisposed) return;
    this.pluginRegistry.setUnsupportedStoredPlugins(inspection?.ok ? inspection.value : []);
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

  private async runCleanupUnsupported(): Promise<Result<{ removed: number }>> {
    if (this.hostDisposed) return fail(pluginPermissionDenied("host disposed"));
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
    if (signal?.aborted) return fail(pluginPermissionDenied("preview cancelled"));
    const request = new AbortController();
    this.pendingPluginPreview = request;
    try {
      const parsed = await readDistribution(entrySource);
      if (!parsed.ok) return parsed;
      const support = this.pluginRegistry.checkExecutionSupport(parsed.value.manifest);
      if (!support.ok) return support;
      if (parsed.value.resources === undefined || parsed.value.integrity === undefined)
        return fail(pluginPackageError("executable package requires resources"));
      const verified = await verifyPluginIntegrity(parsed.value, hashPluginContent);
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
      if (this.pendingPluginPreview === request) this.pendingPluginPreview = null;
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
      return fail(pluginPermissionDenied("installation requires a matching preview"));
    }
    if (executionMode !== getRequiredPluginExecution(preview.manifest)) {
      return fail(pluginPermissionDenied("execution mode differs from plugin requirements"));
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
    const loaded = await this.loadEntryExecutable(resources, executionMode, preview.manifest);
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
    const previous = this.pluginRegistry
      .snapshot()
      .plugins.find((p) => p.manifest.id === manifest.id);
    const replace =
      previous &&
      (!previous.enabled ||
        (previous.manifest.contributes.deviceDescriptions &&
          manifest.contributes.deviceDescriptions));
    if (replace) this.pluginRegistry.unregister(manifest.id);
    const restore = async () => {
      if (previous && replace && !this.hostDisposed)
        await this.registerStoredPlugin(previous);
    };
    const result = this.pluginRegistry.register(manifest, {
      source: "installed",
      resources,
      integrity,
      executionMode,
      approval,
      approvedPermissions: approval.permissions,
      ...(localEntry !== undefined ? { runtime: runtimeFromLocalEntry(localEntry) } : {}),
      ...(remoteRuntime !== undefined ? { remoteRuntime } : {}),
    });
    if (!result.ok) {
      await this.releasePluginRuntime(remoteRuntime);
      await restore();
      return result;
    }
    // 安装确认必须以持久化成功为准：保存失败时回滚，避免“安装成功”后刷新即丢失。
    const saved = await this.flushPlugins();
    if (!saved.ok) {
      this.pluginRegistry.unregister(manifest.id);
      await this.releasePluginRuntime(remoteRuntime);
      await restore();
      return saved;
    }
    return result;
  }

  /** Enable a retained executable only after checking its saved approval. */
  async setPluginEnabled(pluginId: string, enabled: boolean): Promise<Result<void>> {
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
    const isRegistrationCurrent = this.pluginRegistry.captureRegistration(pluginId);
    if (stored?.resources === undefined) {
      this.pluginRegistry.setEnabled(pluginId, true);
      return ok(undefined);
    }
    const verified = await verifyPluginIntegrity(stored, hashPluginContent);
    if (!verified.ok) return verified;
    if (!(await matchesPluginApproval(stored, hashPluginContent))) {
      return fail(pluginPermissionDenied("plugin requires renewed installation consent"));
    }
    if (this.hostDisposed) return fail(pluginPermissionDenied("host disposed"));
    const isCurrent = () =>
      this.pluginEnableRequests.get(pluginId) === request && isRegistrationCurrent();
    if (!isCurrent()) return fail(pluginPermissionDenied("enable request was revoked"));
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
    if (isDeviceOnly(expectedManifest, resources))
      return ok({ manifest: expectedManifest });
    const pluginId = expectedManifest.id;
    const source = extensionSource(expectedManifest, resources, "web");
    if (!source && !expectedManifest.entry?.web) return ok({ manifest: expectedManifest });
    if (!source) return fail(pluginPackageError("Missing web extension"));
    if (!expectedManifest.platform.web && this.baseCapabilities.hostPlugins) {
      if (executionMode !== "same-process")
        return fail(
          pluginPermissionDenied("This executable requires an unavailable Node isolation host."),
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
  protected releasePluginRuntime(runtime: PluginRemoteRuntime | undefined): Promise<void> {
    if (runtime === undefined) return Promise.resolve();
    const released = this.releasedPluginRuntimes.get(runtime);
    if (released !== undefined) return released;
    const disposal = runtime.dispose();
    this.releasedPluginRuntimes.set(runtime, disposal);
    return disposal;
  }

  /** Cancel unregistered loads as well as already active runtimes. */
  protected cancelPluginLoad(pluginId: string): void {
    for (const [runtime, owner] of this.loadingPluginRuntimes) {
      if (owner === pluginId) void this.releasePluginRuntime(runtime);
    }
  }
  protected async registerStoredPlugin(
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
    const approved = verified.ok && (await matchesPluginApproval(stored, hashPluginContent));
    if (this.hostDisposed || !isCurrent()) return false;
    const retainDisabled = (keepApproval: boolean) =>
      this.retainDisabled(stored, resources, isCurrent, keepApproval);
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
    if (stored.manifest.contributes.deviceDescriptions) {
      try {
        const { packageDevices } =
          await import("@mamep2026/plugin-api/devices");
        packageDevices(stored.manifest, resources);
      } catch (error) {
        retainDisabled(approved);
        this.appendPluginMessage("errors.pluginLoadFailed", String(error));
        return false;
      }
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
      ...(stored.integrity !== undefined ? { integrity: stored.integrity } : {}),
      ...(stored.approval !== undefined
        ? {
            approval: stored.approval,
            approvedPermissions: stored.approval.permissions,
          }
        : {}),
      ...(localEntry !== undefined ? { runtime: runtimeFromLocalEntry(localEntry) } : {}),
      ...(remoteRuntime !== undefined ? { remoteRuntime } : {}),
    });
    if (!result.ok) await this.releasePluginRuntime(remoteRuntime);
    return result.ok;
  }

  private retainDisabled(
    stored: StoredPlugin,
    resources: NonNullable<StoredPlugin["resources"]>,
    isCurrent: () => boolean,
    keepApproval: boolean,
  ): void {
    const { executionMode } = stored;
    if (this.hostDisposed || !isCurrent() || this.pluginRegistry.getSource(stored.manifest.id))
      return;
    this.pluginRegistry.register(stored.manifest, {
      source: "installed",
      resources,
      ...(stored.integrity !== undefined ? { integrity: stored.integrity } : {}),
      enabled: false,
      ...(executionMode !== undefined ? { executionMode } : {}),
      ...(keepApproval && stored.approval !== undefined ? { approval: stored.approval } : {}),
    });
  }

  /** 纯清单插件注册 + 恢复启用状态（无执行面，activate/deactivate 均不存在）。 */
  private registerStoredManifest(manifest: PluginManifest, enabled: boolean): void {
    const result = this.pluginRegistry.register(manifest, {
      source: "installed",
    });
    if (!result.ok) return;
    if (enabled !== this.pluginRegistry.isEnabled(manifest.id)) {
      this.pluginRegistry.setEnabled(manifest.id, enabled);
    }
  }
}
