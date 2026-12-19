import { extensionResources } from "../resources/resources";
import { describe, expect, it, vi } from "vitest";
import { fail, ok } from "@mamep2026/domain";
import { createEmptyPluginStoreData } from "./plugin-store";
import { PluginPersistenceCoordinator } from "./plugin-persistence";
import { PluginRegistry } from "../registry/registry";
import type { PluginManifest } from "../manifest/manifest";
import type { PluginStoreData, PluginStorePort } from "./plugin-store";

function manifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id: "installed-a",
    name: "Installed A",
    version: "1.0.0",
    apiVersion: "0.0",
    description: "A user-installed plugin",
    requiredCapabilities: [],
    platform: { web: true, node: false },
    permissions: [],
    contributes: {},
    ...overrides,
  };
}

function makeStore(initial: PluginStoreData | null = null) {
  const saves: PluginStoreData[] = [];
  const store: PluginStorePort = {
    load: vi.fn(async () => {
      if (initial === null) return ok(createEmptyPluginStoreData());
      return ok(initial);
    }),
    save: vi.fn(async (data: PluginStoreData) => {
      saves.push(data);
      return ok(undefined);
    }),
  };
  return { store, saves };
}

describe("PluginPersistenceCoordinator", () => {
  it("retains the queued snapshot when the host disposes its live registry", async () => {
    const registry = new PluginRegistry();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const saved: PluginStoreData[] = [];
    const store: PluginStorePort = {
      load: async () => ok(createEmptyPluginStoreData()),
      save: async (data) => {
        saved.push(data);
        if (saved.length === 1) await gate;
        return ok(undefined);
      },
    };
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();
    registry.register(manifest(), { source: "installed" });
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    registry.setEnabled("installed-a", false);
    const flushed = coordinator.flush();
    coordinator.dispose();
    await registry.dispose();
    release();
    await flushed;
    expect(saved).toHaveLength(2);
    expect(saved[1]?.plugins).toHaveLength(1);
    expect(saved[1]?.plugins[0]?.enabled).toBe(false);
  });
  it("serializes saves and waits for the latest snapshot without persisting host events", async () => {
    const registry = new PluginRegistry();
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const saved: PluginStoreData[] = [];
    const store: PluginStorePort = {
      load: async () => ok(createEmptyPluginStoreData()),
      save: vi.fn(async (data) => {
        saved.push(data);
        if (saved.length === 1) await pending;
        return ok(undefined);
      }),
    };
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();
    registry.register(manifest(), { source: "installed" });
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    registry.setEnabled("installed-a", false);
    const flushed = coordinator.flush();
    await Promise.resolve();
    expect(saved).toHaveLength(1);
    release();
    await flushed;
    expect(saved).toHaveLength(2);
    expect(saved[1]?.plugins[0]?.enabled).toBe(false);
    registry.applyHostSnapshot({
      schemaVersion: 0,
      revision: 1,
      plugins: [],
      error: null,
    });
    await Promise.resolve();
    expect(saved).toHaveLength(2);
    coordinator.dispose();
  });
  it("不因不受支持记录诊断事件落盘", async () => {
    const registry = new PluginRegistry();
    const { store } = makeStore();
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();
    await vi.waitFor(() => expect(store.save).toHaveBeenCalledTimes(1));
    registry.setUnsupportedStoredPlugins([
      {
        pluginId: "broken",
        index: 0,
        errorCode: "PLUGIN_STORE_SCHEMA_INVALID",
        message: "broken",
      },
    ]);
    await Promise.resolve();
    expect(store.save).toHaveBeenCalledTimes(1);
    coordinator.dispose();
  });
  it("start 不自行加载/hydrate（加载与注册由装配方承担）", () => {
    const registry = new PluginRegistry();
    const { store } = makeStore({
      schemaVersion: 0,
      plugins: [{ manifest: manifest(), enabled: false }],
    });
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();
    expect(store.load).not.toHaveBeenCalled();
    expect(registry.getSource("installed-a")).toBeNull();
  });

  it("start 后注册事件触发保存快照", async () => {
    const registry = new PluginRegistry();
    const { store, saves } = makeStore();
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();
    // start 立即落盘当前（空）快照，作为恢复期安装的兜底。
    await vi.waitFor(() => expect(store.save).toHaveBeenCalledTimes(1));
    expect(saves[0]?.plugins).toEqual([]);

    // 装配方注册 installed 插件（带执行面）→ 事件 → 保存。
    registry.register(manifest(), {
      source: "installed",
      runtime: { activate() {} },
      resources: extensionResources("export const manifest = {};"),
      executionMode: "same-process",
    });
    await vi.waitFor(() => expect(store.save).toHaveBeenCalledTimes(2));
    expect(saves[1]?.plugins.map((p) => p.manifest.id)).toEqual([
      "installed-a",
    ]);
    expect(saves[1]?.plugins[0]?.resources?.[0]?.content).toBe(
      "export const manifest = {};",
    );
  });

  it("start 立即落盘订阅前已安装的插件（启动恢复竞态）", async () => {
    const registry = new PluginRegistry();
    // 用户在插件存储加载/执行面恢复完成前完成安装：没有订阅事件可补。
    registry.register(manifest(), { source: "installed" });
    const { store, saves } = makeStore();
    const coordinator = new PluginPersistenceCoordinator(registry, store);

    coordinator.start();
    await coordinator.flush();

    expect(saves.at(-1)?.plugins.map((p) => p.manifest.id)).toEqual([
      "installed-a",
    ]);
  });

  it("启用状态变化触发保存", async () => {
    const registry = new PluginRegistry();
    const { store, saves } = makeStore();
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();

    registry.register(manifest(), { source: "installed" });
    registry.setEnabled("installed-a", false);
    await vi.waitFor(() => expect(store.save).toHaveBeenCalled());
    expect(
      saves[saves.length - 1]?.plugins.find(
        (p) => p.manifest.id === "installed-a",
      )?.enabled,
    ).toBe(false);
  });

  it("内置插件（builtin）不进入持久化快照", async () => {
    const registry = new PluginRegistry();
    const { store } = makeStore();
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();

    registry.register(manifest({ id: "builtin-x" }), { source: "builtin" });
    await vi.waitFor(() => expect(store.save).toHaveBeenCalledTimes(1));
    const lastSave = (store.save as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as PluginStoreData;
    expect(lastSave.plugins).toHaveLength(0);
  });

  it("保存失败经 onError 回调上报且不抛异常", async () => {
    const registry = new PluginRegistry();
    const onError = vi.fn();
    const store: PluginStorePort = {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () =>
        fail(
          Object.assign(new Error("write failed"), {
            code: "PERSISTENCE",
          }) as never,
        ),
      ),
    };
    const coordinator = new PluginPersistenceCoordinator(registry, store, {
      onError,
    });
    coordinator.start();

    registry.register(manifest(), { source: "installed" });
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  });

  it("start 幂等：重复调用不重复订阅；dispose 后不再保存", async () => {
    const registry = new PluginRegistry();
    const { store } = makeStore();
    const coordinator = new PluginPersistenceCoordinator(registry, store);

    coordinator.start();
    coordinator.start();
    await vi.waitFor(() => expect(store.save).toHaveBeenCalledTimes(1));

    coordinator.dispose();
    registry.register(manifest(), { source: "installed" });
    await Promise.resolve();
    expect(store.save).toHaveBeenCalledTimes(1);
  });

  it("执行模式随快照落盘：同进程 / 隔离插件均记录 executionMode", async () => {
    const registry = new PluginRegistry();
    const { store, saves } = makeStore();
    const coordinator = new PluginPersistenceCoordinator(registry, store);
    coordinator.start();

    registry.register(
      manifest({ id: "same-process-x", platform: { web: true, node: true } }),
      { source: "installed", runtime: { activate() {} } },
    );
    await coordinator.flush();
    const last = saves[saves.length - 1];
    expect(last?.schemaVersion).toBe(0);
    expect(last?.plugins[0]?.executionMode).toBe("same-process");
  });
});
