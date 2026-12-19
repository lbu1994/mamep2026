// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import {
  pluginManifestSchema,
  type PluginStoreData,
  type PluginStorePort,
  type UnsupportedStoredPlugin,
} from "@mamep2026/plugin-api/host";
import { BrowserAppHost } from "../hosts/browser/AppHost";

const validManifest = pluginManifestSchema.parse({
  id: "valid-installed",
  name: "Valid Installed",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "",
  platform: { web: true, node: false },
});
const validStored = { manifest: validManifest, enabled: true };
const unsupported: UnsupportedStoredPlugin[] = [
  {
    pluginId: "old-api",
    index: 0,
    errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
    message: "apiVersion differs from host",
  },
];

function storeError(code = "PLUGIN_STORE_SCHEMA_INVALID") {
  return createMamepError({
    code,
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginStoreSchemaInvalid",
    technicalMessage: "stored plugin data is invalid",
  });
}

function makeHost(store: PluginStorePort): BrowserAppHost {
  return new BrowserAppHost({
    platform: null,
    repository: new InMemoryWorkspaceRepository(),
    mockTransport: true,
    pluginStore: store,
    yieldToMainThread: async () => {},
  });
}

describe("插件存储恢复（清理不受支持的插件）", () => {
  it("启动加载失败时记录诊断且不启动持久化", async () => {
    const store: PluginStorePort = {
      load: vi.fn(async () => fail(storeError())),
      save: vi.fn(async () => ok(undefined)),
      inspectUnsupported: vi.fn(async () => ok(unsupported)),
      cleanupUnsupported: vi.fn(async () => ok({ removed: 1 })),
    };
    const host = makeHost(store);
    try {
      await host.startPlugins();
      expect(host.pluginRegistry.getUnsupportedStoredPlugins()).toEqual(
        unsupported,
      );
      expect(host.pluginRegistry.list()).toEqual([]);
      expect(store.save).not.toHaveBeenCalled();
      expect((await host.flushPlugins()).ok).toBe(false);
    } finally {
      await host.dispose();
    }
  });

  it("清理成功后重新加载合法插件并恢复持久化", async () => {
    let loadFails = true;
    const data: PluginStoreData = {
      schemaVersion: 0,
      plugins: [validStored],
    };
    const store: PluginStorePort = {
      load: vi.fn(async () =>
        loadFails ? fail(storeError()) : ok(data),
      ),
      save: vi.fn(async () => ok(undefined)),
      inspectUnsupported: vi.fn(async () => ok(loadFails ? unsupported : [])),
      cleanupUnsupported: vi.fn(async () => {
        loadFails = false;
        return ok({ removed: 1 });
      }),
    };
    const host = makeHost(store);
    try {
      await host.startPlugins();
      expect(host.pluginRegistry.list()).toEqual([]);

      const result = await host.cleanupUnsupportedPlugins();
      expect(result).toEqual({ ok: true, value: { removed: 1 } });
      expect(host.pluginRegistry.getUnsupportedStoredPlugins()).toEqual([]);
      expect(host.pluginRegistry.list().map((plugin) => plugin.id)).toEqual([
        validManifest.id,
      ]);
      expect(host.pluginRegistry.getLoadErrors()).toEqual([]);
      expect((await host.flushPlugins()).ok).toBe(true);
    } finally {
      await host.dispose();
    }
  });

  it("清理失败时保留诊断并返回错误", async () => {
    const cleanupError = storeError("PLUGIN_STORE_WRITE_FAILED");
    const store: PluginStorePort = {
      load: vi.fn(async () => fail(storeError())),
      save: vi.fn(async () => ok(undefined)),
      inspectUnsupported: vi.fn(async () => ok(unsupported)),
      cleanupUnsupported: vi.fn(async () => fail(cleanupError)),
    };
    const host = makeHost(store);
    try {
      await host.startPlugins();
      const result = await host.cleanupUnsupportedPlugins();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("PLUGIN_STORE_WRITE_FAILED");
      expect(host.pluginRegistry.getUnsupportedStoredPlugins()).toEqual(
        unsupported,
      );
    } finally {
      await host.dispose();
    }
  });

  it("存储不支持清理时返回能力错误", async () => {
    const store: PluginStorePort = {
      load: vi.fn(
        async (): Promise<Result<PluginStoreData>> =>
          ok({ schemaVersion: 0, plugins: [] }),
      ),
      save: vi.fn(async () => ok(undefined)),
    };
    const host = makeHost(store);
    try {
      host.pluginRegistry.setUnsupportedStoredPlugins(unsupported);
      const result = await host.cleanupUnsupportedPlugins();
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.error.code).toBe("PLUGIN_STORE_RECOVERY_UNAVAILABLE");
    } finally {
      await host.dispose();
    }
  });

  it("并发点击复用同一次清理", async () => {
    let release: (value: Result<{ removed: number }>) => void = () => {};
    const cleanupUnsupported = vi.fn(
      () =>
        new Promise<Result<{ removed: number }>>((resolve) => {
          release = resolve;
        }),
    );
    const store: PluginStorePort = {
      load: vi.fn(async () => fail(storeError())),
      save: vi.fn(async () => ok(undefined)),
      inspectUnsupported: vi.fn(async () => ok(unsupported)),
      cleanupUnsupported,
    };
    const host = makeHost(store);
    try {
      await host.startPlugins();
      const first = host.cleanupUnsupportedPlugins();
      const second = host.cleanupUnsupportedPlugins();
      expect(second).toBe(first);
      expect(cleanupUnsupported).toHaveBeenCalledTimes(1);
      release(ok({ removed: 1 }));
      await first;
    } finally {
      await host.dispose();
    }
  });
});
