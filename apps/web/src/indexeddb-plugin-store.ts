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
import type { PluginStoreData, PluginStorePort } from "@mamep2026/plugin-api";
import {
  createEmptyPluginStoreData,
  parsePluginStoreData,
  pluginStoreDataSchema,
} from "@mamep2026/plugin-api";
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

export class IndexedDBPluginStore implements PluginStorePort {
  private readonly store: KeyValueStore;

  private readonly discardLegacy: boolean;

  constructor(store: KeyValueStore, version?: string) {
    this.discardLegacy = discardLegacyStorage(version);
    this.store = store;
  }

  async load(): Promise<Result<PluginStoreData>> {
    try {
      if (this.discardLegacy) await this.store.delete("plugins");
      const raw = await this.store.get(PLUGINS_KEY);
      if (raw === undefined) return ok(createEmptyPluginStoreData());
      return parsePluginStoreData(raw);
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
      if (previous !== undefined) {
        const checked = parsePluginStoreData(previous);
        if (!checked.ok) return checked;
      }
      await this.store.put(PLUGINS_KEY, validated.data);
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
}
