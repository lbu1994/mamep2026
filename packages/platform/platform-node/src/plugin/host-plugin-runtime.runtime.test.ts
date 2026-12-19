import { extensionResources } from "@mamep2026/plugin-api/host";
import { describe, expect, it, vi } from "vitest";
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";
import { createCodecRegistry, registerBasicTablesCodecs } from "@mamep2026/communication";
import {
  type PluginStoreData,
  type PluginStorePort,
  type StoredPlugin,
} from "@mamep2026/plugin-api/host";
import { createHostPluginRuntime, type HostPluginIssue } from "./host-plugin-runtime";
import {
  MemoryPluginStore,
  entrySource,
  storedPlugin,
  activations,
} from "./host-plugin-runtime.test-utils";

describe("HostPluginRuntime", () => {
  it.each(["source", "mode", "manifest", "missing"] as const)(
    "rejects %s tampering in persisted host consent on restart",
    async (change) => {
      const log = activations();
      const store = new MemoryPluginStore();
      const record = storedPlugin({ pluginId: "approved" });
      store.setPlugins([record]);
      const first = createHostPluginRuntime({ store });
      await first.sync();
      expect(first.listLoadedPluginIds()).toEqual(["approved"]);
      first.dispose();
      log.length = 0;

      const tampered = { ...record };
      if (change === "source")
        tampered.resources = extensionResources(
          tampered.resources?.[0]?.content + '\nthrow new Error("Unapproved source executed");',
        );
      if (change === "mode") {
        // An isolated approval must never authorize execution in the Node host.
        tampered.approval = storedPlugin({
          pluginId: "approved",
          executionMode: "isolated",
        }).approval;
      }
      if (change === "manifest") tampered.manifest = { ...record.manifest, version: "2.0.0" };
      if (change === "missing") delete tampered.approval;
      store.setPlugins([tampered]);
      const issues: HostPluginIssue[] = [];
      const restarted = createHostPluginRuntime({
        store,
        onIssue: (issue) => issues.push(issue),
      });
      try {
        await restarted.sync();
        expect(restarted.listLoadedPluginIds()).toEqual([]);
        expect(log).toEqual([]);
        expect(issues).toEqual([
          expect.objectContaining({
            pluginId: "approved",
            code:
              change === "source" || change === "manifest"
                ? "PLUGIN_PACKAGE_INVALID"
                : "PLUGIN_PERMISSION_DENIED",
          }),
        ]);
      } finally {
        restarted.dispose();
      }
    },
  );

  it("首次 sync：只加载「已启用 + same-process + 有 entrySource」插件，并把同步能力注册到宿主注册表", async () => {
    const log = activations();
    const store = new MemoryPluginStore();
    store.setPlugins([
      storedPlugin({
        pluginId: "alpha",
        source: entrySource({
          pluginId: "alpha",
          transformId: "transform",
          protocolId: "alpha-protocol",
        }),
      }),
      // 隔离线程执行：宿主不加载（无法贡献同步能力）
      storedPlugin({ pluginId: "beta", executionMode: "isolated" }),
      // 纯清单插件（有 executionMode 但无 entrySource）：无执行面
      {
        manifest: {
          id: "gamma",
          name: "gamma",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "manifest only",
          platform: { web: true, node: true },
          requiredCapabilities: [],
          permissions: [],
          contributes: {},
        },
        enabled: true,
        executionMode: "same-process",
      },
      // 已禁用：宿主不加载（避免禁用插件在宿主侧残留同步能力）
      storedPlugin({ pluginId: "delta", enabled: false }),
    ]);

    const runtime = createHostPluginRuntime({ store });
    await runtime.sync();

    expect(runtime.listLoadedPluginIds()).toEqual(["alpha"]);
    expect(log).toEqual(["alpha"]);

    const transform = runtime.resolveAddressTransform("alpha:transform");
    expect(transform).not.toBeNull();
    const applied = transform?.apply(1000);
    expect(applied?.ok && applied.value).toBe(999);
    expect(runtime.resolveAddressTransform("beta:t")).toBeNull();
    expect(runtime.getCodecRegistry().list()).toContain("alpha:alpha-protocol");
  });

  it("未变化时重复 sync 幂等（不重复激活）", async () => {
    const log = activations();
    const store = new MemoryPluginStore();
    store.setPlugins([storedPlugin({ pluginId: "alpha" })]);
    const runtime = createHostPluginRuntime({ store });

    await runtime.sync();
    await runtime.sync();

    expect(log).toEqual(["alpha"]);
    expect(runtime.listLoadedPluginIds()).toEqual(["alpha"]);
  });

  it("注入的 codecRegistry 为同一引用（宿主会话持有的稳定注册表）", async () => {
    const store = new MemoryPluginStore();
    const codecRegistry = createCodecRegistry();
    const runtime = createHostPluginRuntime({ store, codecRegistry });
    expect(runtime.getCodecRegistry()).toBe(codecRegistry);

    store.setPlugins([
      storedPlugin({
        pluginId: "alpha",
        source: entrySource({
          pluginId: "alpha",
          protocolId: "alpha-protocol",
        }),
      }),
    ]);
    await runtime.sync();
    expect(codecRegistry.list()).toContain("alpha:alpha-protocol");
  });

  it("禁用 → sync 后卸载并回收同步能力（变换不再可解析）", async () => {
    activations();
    const store = new MemoryPluginStore();
    store.setPlugins([storedPlugin({ pluginId: "alpha" })]);
    const runtime = createHostPluginRuntime({ store });
    await runtime.sync();
    expect(runtime.resolveAddressTransform("alpha:t")).not.toBeNull();

    store.setPlugins([storedPlugin({ pluginId: "alpha", enabled: false })]);
    await runtime.sync();

    expect(runtime.listLoadedPluginIds()).toEqual([]);
    expect(runtime.resolveAddressTransform("alpha:t")).toBeNull();
  });

  it("卸载（存储中移除）→ sync 后宿主不再加载", async () => {
    activations();
    const store = new MemoryPluginStore();
    store.setPlugins([storedPlugin({ pluginId: "alpha" })]);
    const runtime = createHostPluginRuntime({ store });
    await runtime.sync();

    store.setPlugins([]);
    await runtime.sync();

    expect(runtime.listLoadedPluginIds()).toEqual([]);
    expect(runtime.resolveAddressTransform("alpha:t")).toBeNull();
  });

  it("entrySource 变化 → 重建：新变换生效、旧变换消失", async () => {
    const log = activations();
    const store = new MemoryPluginStore();
    store.setPlugins([storedPlugin({ pluginId: "alpha" })]);
    const runtime = createHostPluginRuntime({ store });
    await runtime.sync();
    expect(runtime.resolveAddressTransform("alpha:t")).not.toBeNull();

    store.setPlugins([
      storedPlugin({
        pluginId: "alpha",
        source: entrySource({ pluginId: "alpha", transformId: "t-v2" }),
      }),
    ]);
    await runtime.sync();

    expect(runtime.resolveAddressTransform("alpha:t")).toBeNull();
    expect(runtime.resolveAddressTransform("alpha:t-v2")).not.toBeNull();
    expect(log).toEqual(["alpha", "alpha"]);
  });

  it("加载失败隔离：坏 entry 不影响其它插件，并上报 PLUGIN_LOAD_FAILED", async () => {
    activations();
    const store = new MemoryPluginStore();
    const issues: HostPluginIssue[] = [];
    store.setPlugins([
      storedPlugin({
        pluginId: "broken",
        source: "export const manifest = {;",
      }),
      storedPlugin({ pluginId: "alpha" }),
    ]);
    const runtime = createHostPluginRuntime({
      store,
      onIssue: (issue) => issues.push(issue),
    });

    await runtime.sync();

    expect(runtime.listLoadedPluginIds()).toEqual(["alpha"]);
    expect(runtime.resolveAddressTransform("alpha:t")).not.toBeNull();
    expect(issues).toContainEqual(
      expect.objectContaining({
        pluginId: "broken",
        code: "PLUGIN_LOAD_FAILED",
      }),
    );
  });

  it("activate 抛错隔离：上报 PLUGIN_HOOK_FAILED，其它插件仍可用", async () => {
    activations();
    const store = new MemoryPluginStore();
    const issues: HostPluginIssue[] = [];
    store.setPlugins([
      storedPlugin({
        pluginId: "alpha",
        source: entrySource({ pluginId: "alpha", failOnActivate: true }),
      }),
      storedPlugin({ pluginId: "beta" }),
    ]);
    const runtime = createHostPluginRuntime({
      store,
      onIssue: (issue) => issues.push(issue),
    });

    await runtime.sync();

    expect(issues).toContainEqual(
      expect.objectContaining({
        pluginId: "alpha",
        code: "PLUGIN_HOOK_FAILED",
      }),
    );
    expect(runtime.resolveAddressTransform("beta:t")).not.toBeNull();
  });

  it("store 记录清单不合法 → 上报 PLUGIN_MANIFEST_INVALID 且不加载", async () => {
    activations();
    const store = new MemoryPluginStore();
    const issues: HostPluginIssue[] = [];
    store.setPlugins([
      {
        manifest: {
          id: "broken-manifest",
        } as unknown as StoredPlugin["manifest"],
        enabled: true,
        resources: extensionResources(entrySource({ pluginId: "broken-manifest" })),
        executionMode: "same-process",
      },
    ]);
    const runtime = createHostPluginRuntime({
      store,
      onIssue: (issue) => issues.push(issue),
    });

    await runtime.sync();

    expect(runtime.listLoadedPluginIds()).toEqual([]);
    expect(issues).toContainEqual(
      expect.objectContaining({
        pluginId: "broken-manifest",
        code: "PLUGIN_MANIFEST_INVALID",
      }),
    );
  });

  it("entry 清单 apiVersion 不兼容 → 上报 PLUGIN_VERSION_INCOMPATIBLE 且不加载", async () => {
    activations();
    const store = new MemoryPluginStore();
    const issues: HostPluginIssue[] = [];
    store.setPlugins([
      storedPlugin({
        pluginId: "alpha",
        source: entrySource({ pluginId: "alpha", apiVersion: "9.0" }),
        apiVersion: "9.0",
      }),
    ]);
    const runtime = createHostPluginRuntime({
      store,
      onIssue: (issue) => issues.push(issue),
    });

    await runtime.sync();

    expect(runtime.listLoadedPluginIds()).toEqual([]);
    expect(issues).toContainEqual(expect.objectContaining({ code: "PLUGIN_VERSION_INCOMPATIBLE" }));
  });

  it("存储 load 失败 → 上报错误且不抛出", async () => {
    const issue = vi.fn();
    const store: PluginStorePort = {
      load: () =>
        Promise.resolve(
          fail(
            createMamepError({
              code: "PLUGIN_STORE_LOAD_FAILED",
              category: "persistence",
              userMessageKey: "errors.pluginStoreLoadFailed",
              technicalMessage: "boom",
            }),
          ),
        ),
      save: () => Promise.resolve(ok(undefined)),
    };
    const runtime = createHostPluginRuntime({ store, onIssue: issue });

    await runtime.sync();

    expect(issue).toHaveBeenCalledWith(
      expect.objectContaining({ code: "PLUGIN_STORE_LOAD_FAILED" }),
    );
  });

  it("dispose：注销全部并清空注册表", async () => {
    activations();
    const store = new MemoryPluginStore();
    store.setPlugins([storedPlugin({ pluginId: "alpha" })]);
    const runtime = createHostPluginRuntime({ store });
    await runtime.sync();

    runtime.dispose();

    expect(runtime.listLoadedPluginIds()).toEqual([]);
    expect(runtime.resolveAddressTransform("alpha:t")).toBeNull();
  });

  it("does not load plugins from a store response delivered after disposal", async () => {
    let complete: (result: Result<PluginStoreData>) => void = () => {};
    const load = vi.fn(
      () =>
        new Promise<Result<PluginStoreData>>((resolve) => {
          complete = resolve;
        }),
    );
    const runtime = createHostPluginRuntime({
      store: { load, save: async () => ok(undefined) },
    });
    const syncing = runtime.sync();
    runtime.dispose();
    complete(ok({ schemaVersion: 0, plugins: [storedPlugin({ pluginId: "late" })] }));
    await syncing;
    await runtime.sync();
    expect(runtime.listLoadedPluginIds()).toEqual([]);
    expect(load).toHaveBeenCalledOnce();
  });
});

describe("host codec generations", () => {
  it.each(["disable", "uninstall", "dispose", "source"] as const)(
    "revokes old codec leases on %s",
    async (change) => {
      const store = new MemoryPluginStore();
      const codecs = createCodecRegistry();
      registerBasicTablesCodecs(codecs);
      const coreIds = codecs.list();
      const record = storedPlugin({
        pluginId: "vendor",
        source: entrySource({ pluginId: "vendor", protocolId: "vendor-codec" }),
      });
      store.setPlugins([record]);
      const runtime = createHostPluginRuntime({ store, codecRegistry: codecs });
      await runtime.sync();
      const lease = codecs.capture("vendor:vendor-codec");
      expect(lease?.isCurrent()).toBe(true);
      if (change === "dispose") runtime.dispose();
      else {
        store.setPlugins(
          change === "uninstall"
            ? []
            : [
                change === "disable"
                  ? { ...record, enabled: false }
                  : storedPlugin({
                      pluginId: "vendor",
                      source: record.resources?.[0]?.content + "\n// Updated source",
                    }),
              ],
        );
        await runtime.sync();
      }
      expect(lease?.isCurrent()).toBe(false);
      expect(codecs.list()).toEqual(
        change === "source" ? [...coreIds, "vendor:vendor-codec"] : coreIds,
      );
      if (change !== "dispose") {
        store.setPlugins([record]);
        await runtime.sync();
        expect(codecs.get("vendor:vendor-codec")).toBeDefined();
        expect(lease?.isCurrent()).toBe(false);
      }
      runtime.dispose();
      expect(codecs.list()).toEqual(coreIds);
    },
  );

  it("coalesces a second sync while a stale store load is pending", async () => {
    const store = new MemoryPluginStore();
    const record = storedPlugin({
      pluginId: "vendor",
      source: entrySource({ pluginId: "vendor", protocolId: "vendor-codec" }),
    });
    store.setPlugins([record]);
    const runtime = createHostPluginRuntime({ store });
    await runtime.sync();
    const lease = runtime.getCodecRegistry().capture("vendor:vendor-codec");
    const snapshot = await store.load();
    let release: (value: Result<PluginStoreData>) => void = () => {};
    const pending = new Promise<Result<PluginStoreData>>((resolve) => {
      release = resolve;
    });
    const load = vi.spyOn(store, "load").mockReturnValueOnce(pending);
    const first = runtime.sync();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    store.setPlugins([]);
    const second = runtime.sync();
    release(snapshot);
    await Promise.all([first, second]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(lease?.isCurrent()).toBe(false);
    expect(runtime.getCodecRegistry().get("vendor:vendor-codec")).toBeUndefined();
    runtime.dispose();
  });
});
