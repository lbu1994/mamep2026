/**
 * Renderer 插件存储薄桥。
 * 实现 PluginStorePort：经 preload/vscode-bridge 白名单桥（window.mamepHost）调用
 * 主进程/扩展宿主持久化（plugin-store-load / plugin-store-save）。Electron 主进程
 * userData plugins-v0.json、VSCode Extension Host globalState；Renderer 不直接触碰
 * 文件系统。载荷与 plugin-api 的 PluginStoreData 结构一致（结构收窄，非蒙混），
 * 本层直接透传；主进程/扩展宿主负责 Zod 校验与原子落盘。
 */
import type { Result } from "@mamep2026/domain";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import type {
  PluginStoreData,
  PluginStorePort,
  UnsupportedStoredPlugin,
} from "@mamep2026/plugin-api/host";
import type { MamepHostApi } from "@mamep2026/platform-api";
import {
  pluginStoreCleanupResponseSchema,
  pluginStoreInspectResponseSchema,
} from "@mamep2026/platform-api";

function schemaInvalidError(technicalMessage: string) {
  return createMamepError({
    code: "PLUGIN_STORE_SCHEMA_INVALID",
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginStoreSchemaInvalid",
    technicalMessage,
  });
}

function recoveryUnavailableError() {
  return createMamepError({
    code: "PLUGIN_STORE_RECOVERY_UNAVAILABLE",
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginStoreError",
    technicalMessage: "plugin store recovery is unavailable",
  });
}

type PluginStoreBridge = Pick<
  MamepHostApi,
  "pluginStoreLoad" | "pluginStoreSave"
> &
  Partial<Pick<MamepHostApi, "pluginStoreInspect" | "pluginStoreCleanup">>;

export class BridgePluginStore implements PluginStorePort {
  private readonly bridge: PluginStoreBridge;

  constructor(bridge: PluginStoreBridge) {
    this.bridge = bridge;
  }

  async load(): Promise<Result<PluginStoreData>> {
    const result = await this.bridge.pluginStoreLoad();
    if (!result.ok) return result;
    // PluginStoreDataPayload 与 PluginStoreData 结构一致（schemaVersion:0 + plugins），
    // 直接透传；主进程返回空数组 = 首次启动（非错误）。
    return ok(result.value);
  }

  async save(data: PluginStoreData): Promise<Result<void>> {
    const result = await this.bridge.pluginStoreSave(data);
    if (!result.ok) return result;
    return ok(undefined);
  }

  /** 宿主未提供恢复能力时返回结构化错误（按钮不会因此误启用）。 */
  async inspectUnsupported(): Promise<
    Result<readonly UnsupportedStoredPlugin[]>
  > {
    const inspect = this.bridge.pluginStoreInspect;
    if (inspect === undefined) return fail(recoveryUnavailableError());
    const result = await inspect.call(this.bridge);
    if (!result.ok) return result;
    const parsed = pluginStoreInspectResponseSchema.safeParse(result.value);
    if (!parsed.success) return fail(schemaInvalidError(parsed.error.message));
    return ok(parsed.data.unsupported);
  }

  async cleanupUnsupported(): Promise<Result<{ removed: number }>> {
    const cleanup = this.bridge.pluginStoreCleanup;
    if (cleanup === undefined) return fail(recoveryUnavailableError());
    const result = await cleanup.call(this.bridge);
    if (!result.ok) return result;
    const parsed = pluginStoreCleanupResponseSchema.safeParse(result.value);
    if (!parsed.success) return fail(schemaInvalidError(parsed.error.message));
    return ok(parsed.data);
  }
}
