/**
 * 浏览器插件存储。
 * 实现 PluginStorePort：IndexedDB KV（createIdbKeyValueStore，与工作区仓储同一
 * 键值库，独立 key "plugins-v0"）。存储语义与主进程 plugins-v0.json / VSCode globalState
 * 一致：schemaVersion 0 + installed 插件清单 + 启用状态；load/save 均经
 * pluginStoreDataSchema 校验，损坏数据返回结构化错误（category plugin）。
 */
import { createMamepError } from "@mamep2026/domain";
import type { Result } from "@mamep2026/domain";
import { discardLegacyStorage, fail, ok } from "@mamep2026/domain";
import type {
  PluginStoreData,
  PluginStorePort,
  UnsupportedStoredPlugin,
} from "@mamep2026/plugin-api/host";
import {
  createEmptyPluginStoreData,
  parsePluginStoreData,
  separateRetired,
  pluginStoreDataSchema,
  salvagePluginStoreData,
} from "@mamep2026/plugin-api/host";
import type { KeyValueStore } from "@mamep2026/platform-web";

const PLUGINS_KEY = "plugins-v0";

function pluginStoreError(
  code: string,
  technicalMessage: string,
  cause?: unknown,
) {
  return createMamepError({
    code,
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginStoreError",
    technicalMessage,
    cause,
  });
}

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

export class IndexedDBPluginStore implements PluginStorePort {
  private readonly store: KeyValueStore;

  private readonly discardLegacy: boolean;

  constructor(store: KeyValueStore, version?: string) {
    this.discardLegacy = discardLegacyStorage(version);
    this.store = store;
  }

  async load(readOnly = false): Promise<Result<PluginStoreData>> {
    try {
      if (!readOnly && this.discardLegacy) await this.store.delete("plugins");
      const raw = await this.store.get(PLUGINS_KEY);
      if (raw === undefined) return ok(createEmptyPluginStoreData());
      return parsePluginStoreData(separateRetired(raw).active);
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_LOAD_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }

  async save(data: PluginStoreData): Promise<Result<void>> {
    try {
      const validated = pluginStoreDataSchema.safeParse(data);
      if (!validated.success) {
        return fail(
          createMamepError({
            code: "PLUGIN_STORE_SCHEMA_INVALID",
            category: "plugin",
            severity: "error",
            retryable: false,
            userMessageKey: "errors.pluginStoreSchemaInvalid",
            technicalMessage: `plugin store data is invalid: ${validated.error.message}`,
          }),
        );
      }
      const previous = await this.store.get(PLUGINS_KEY);
      const { active, retired } = separateRetired(previous);
      if (previous !== undefined) {
        const checked = parsePluginStoreData(active);
        if (!checked.ok) return checked;
      }
      await this.store.put(PLUGINS_KEY, {
        ...validated.data,
        plugins: [...validated.data.plugins, ...retired],
      });
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("mamep-simulation-v1");
        channel.postMessage("changed.v1");
        channel.close();
      }
      return ok(undefined);
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_WRITE_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }

  /** 只读诊断：顶层结构可识别时返回逐条抢救出的不可用记录。 */
  async inspectUnsupported(): Promise<
    Result<readonly UnsupportedStoredPlugin[]>
  > {
    try {
      const raw = await this.store.get(PLUGINS_KEY);
      if (raw === undefined) return ok([]);
      const salvage = salvagePluginStoreData(raw);
      if (salvage === null)
        return fail(
          schemaInvalidError("plugin store structure cannot be recovered"),
        );
      return ok(salvage.unsupported);
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_LOAD_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }

  /**
   * 删除无法解析的记录并保留其余记录。
   * 不复用 save()：它会校验旧值，旧值损坏时无法写回清理结果。
   */
  async cleanupUnsupported(): Promise<Result<{ removed: number }>> {
    try {
      const raw = await this.store.get(PLUGINS_KEY);
      if (raw === undefined) return ok({ removed: 0 });
      const salvage = salvagePluginStoreData(raw);
      if (salvage === null)
        return fail(
          schemaInvalidError("plugin store structure cannot be recovered"),
        );
      if (salvage.unsupported.length === 0) return ok({ removed: 0 });
      const validated = pluginStoreDataSchema.safeParse(salvage.data);
      if (!validated.success)
        return fail(schemaInvalidError(validated.error.message));
      await this.store.put(PLUGINS_KEY, validated.data);
      return ok({ removed: salvage.unsupported.length });
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_WRITE_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }
}
