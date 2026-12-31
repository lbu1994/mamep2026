/**
 * IndexedDBPluginStore 单测。
 * 注入 fake KeyValueStore，覆盖：首次 load（无 key）空存储、roundtrip、损坏数据错误、
 * 非法数据拒绝写入、存储异常错误映射（category plugin）。
 */
import { extensionResources } from "@mamep2026/plugin-api/host";
import { describe, expect, it } from "vitest";
import type { KeyValueStore } from "@mamep2026/platform-web";
import { IndexedDBPluginStore } from "./indexeddb-plugin-store";
import type { PluginStoreData } from "@mamep2026/plugin-api/host";

const manifest = {
  id: "installed-a",
  name: "Installed A",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "A user-installed plugin",
  requiredCapabilities: [],
  platform: { web: true, node: false },
  permissions: [],
  contributes: { panels: [] },
};

function storeData(): PluginStoreData {
  return { schemaVersion: 0, plugins: [{ manifest, enabled: true }] };
}

it("reads simulation plugins without cleaning normal storage", async () => {
  const { kv } = makeKv(storeData());
  const deleted: string[] = [];
  kv.delete = async (key) => { deleted.push(key); };
  const store = new IndexedDBPluginStore(kv, "0.38.3");
  expect(await store.load(true)).toEqual({ ok: true, value: storeData() });
  expect(deleted).toEqual([]);
});

function makeKv(initial?: unknown): {
  kv: KeyValueStore;
  stored: { value: unknown };
} {
  const stored: { value: unknown } = { value: initial };
  return {
    kv: {
      get: async (key: string) =>
        key === "plugins-v0" ? stored.value : undefined,
      put: async (key: string, value: unknown) => {
        if (key === "plugins-v0") stored.value = value;
      },
      delete: async (key) => {
        if (key === "plugins-v0") stored.value = undefined;
      },
    },
    stored,
  };
}

describe("IndexedDBPluginStore", () => {
  it.each(["0.20.0", "1.0.0"])(
    "handles v1–v7 at version %s across restarts",
    async (version) => {
      for (const schemaVersion of [1, 2, 3, 4, 5, 6, 7]) {
        const old = { schemaVersion, plugins: [{ entrySource: "old" }] };
        const records = new Map<string, unknown>([["plugins", old]]);
        const kv: KeyValueStore = {
          get: async (key) => records.get(key),
          put: async (key, value) => {
            records.set(key, value);
          },
          delete: async (key) => {
            records.delete(key);
          },
        };
        const store = new IndexedDBPluginStore(kv, version);
        expect(await store.load()).toEqual({
          ok: true,
          value: { schemaVersion: 0, plugins: [] },
        });
        expect((await store.save(storeData())).ok).toBe(true);
        expect(await new IndexedDBPluginStore(kv, version).load()).toEqual({
          ok: true,
          value: storeData(),
        });
        expect(records.get("plugins")).toEqual(
          version === "1.0.0" ? old : undefined,
        );
      }
    },
  );

  it("首次 load（无 key）返回空插件存储", async () => {
    const { kv } = makeKv(undefined);
    const store = new IndexedDBPluginStore(kv);
    const result = await store.load();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        schemaVersion: 0,
        plugins: [],
      });
    }
  });

  it("save 后 load 往返一致（roundtrip）", async () => {
    const { kv } = makeKv(undefined);
    const store = new IndexedDBPluginStore(kv);
    const data = storeData();
    expect((await store.save(data)).ok).toBe(true);
    const loaded = await store.load();
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.value).toEqual(data);
  });

  it("损坏数据返回结构化错误（category plugin）", async () => {
    const { kv } = makeKv({ schemaVersion: 0, plugins: "oops" });
    const store = new IndexedDBPluginStore(kv);
    const result = await store.load();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_SCHEMA_INVALID");
      expect(result.error.category).toBe("plugin");
    }
  });

  it("非法数据拒绝写入", async () => {
    const { kv, stored } = makeKv(undefined);
    const store = new IndexedDBPluginStore(kv);
    const result = await store.save({
      schemaVersion: 0,
      plugins: [{ manifest: { id: "x" }, enabled: true }],
    } as unknown as PluginStoreData);
    expect(result.ok).toBe(false);
    expect(stored.value).toBeUndefined();
  });

  it("存储异常映射为 PLUGIN_STORE_LOAD_FAILED（category plugin）", async () => {
    const kv: KeyValueStore = {
      get: async () => {
        throw new Error("idb blocked");
      },
      put: async () => undefined,
      delete: async () => undefined,
    };
    const store = new IndexedDBPluginStore(kv);
    const result = await store.load();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_LOAD_FAILED");
      expect(result.error.category).toBe("plugin");
    }
  });

  it("诊断出无法解析的记录且不修改存储", async () => {
    const initial = {
      schemaVersion: 0,
      plugins: [
        { manifest, enabled: true },
        {
          manifest: { ...manifest, id: "old-api", apiVersion: "9.9" },
          enabled: true,
        },
      ],
    };
    const { kv, stored } = makeKv(initial);
    const store = new IndexedDBPluginStore(kv);
    const result = await store.inspectUnsupported();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(1);
      expect(result.value[0]).toMatchObject({
        pluginId: "old-api",
        index: 1,
        errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
      });
    }
    expect(stored.value).toBe(initial);
  });

  it("清理只删除坏记录并保留合法记录", async () => {
    const { kv, stored } = makeKv({
      schemaVersion: 0,
      plugins: [
        {
          manifest,
          enabled: true,
          approval: undefined,
          resources: extensionResources("export const manifest = {};"),
          executionMode: "same-process",
        },
        { manifest: { id: "broken" }, enabled: true },
      ],
    });
    const store = new IndexedDBPluginStore(kv);
    const result = await store.cleanupUnsupported();
    expect(result).toEqual({ ok: true, value: { removed: 1 } });
    expect(stored.value).toEqual({
      schemaVersion: 0,
      plugins: [
        {
          manifest,
          enabled: true,
          resources: extensionResources("export const manifest = {};"),
          executionMode: "same-process",
        },
      ],
    });
  });

  it("没有坏记录时清理为 no-op", async () => {
    const { kv, stored } = makeKv(storeData());
    const store = new IndexedDBPluginStore(kv);
    expect(await store.cleanupUnsupported()).toEqual({
      ok: true,
      value: { removed: 0 },
    });
    expect(stored.value).toEqual(storeData());
  });

  it("顶层结构不可抢救时诊断与清理均失败", async () => {
    const { kv } = makeKv({ schemaVersion: 1, plugins: [] });
    const store = new IndexedDBPluginStore(kv);
    for (const result of [
      await store.inspectUnsupported(),
      await store.cleanupUnsupported(),
    ]) {
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.error.code).toBe("PLUGIN_STORE_SCHEMA_INVALID");
    }
  });

  it("清理写入失败映射为 PLUGIN_STORE_WRITE_FAILED", async () => {
    const kv: KeyValueStore = {
      get: async () => ({
        schemaVersion: 0,
        plugins: [validPluginRecord(), { manifest: { id: "broken" }, enabled: true }],
      }),
      put: async () => {
        throw new Error("idb blocked");
      },
      delete: async () => undefined,
    };
    const store = new IndexedDBPluginStore(kv);
    const result = await store.cleanupUnsupported();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_WRITE_FAILED");
      expect(result.error.category).toBe("plugin");
    }
  });
});

function validPluginRecord() {
  return { manifest, enabled: true };
}

it("keeps retired v0 tools out of the active set and preserves their bytes until cleanup", async () => {
  const old = {
    manifest: {
      ...manifest,
      id: "retired",
      contributes: { tools: [{ id: "old" }] },
    },
    enabled: true,
    entrySource: "untrusted",
  };
  const current = storeData();
  const mixed = { schemaVersion: 0, plugins: [...current.plugins, old] };
  const { kv, stored } = makeKv(mixed);
  const store = new IndexedDBPluginStore(kv);
  expect(await store.load()).toEqual({ ok: true, value: current });
  expect(await store.inspectUnsupported()).toMatchObject({
    ok: true,
    value: [{ pluginId: "retired", index: 1 }],
  });
  expect((await store.save(current)).ok).toBe(true);
  expect(stored.value).toEqual(mixed);
  expect(await store.cleanupUnsupported()).toEqual({
    ok: true,
    value: { removed: 1 },
  });
  expect(stored.value).toEqual(current);
});
