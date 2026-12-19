// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import {
  createEmptyPluginStoreData,
  pluginManifestSchema,
  type PluginStoreData,
} from "@mamep2026/plugin-api/host";
import { BrowserAppHost } from "../hosts/browser/AppHost";

vi.mock("@mamep2026/platform-web", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@mamep2026/platform-web")>();
  return {
    ...original,
    hashPluginContent: async () => "a".repeat(64),
  };
});

function manifest(id: string) {
  return pluginManifestSchema.parse({
    id,
    name: id,
    description: id,
    version: "1.0.0",
    apiVersion: "0.0",
    platform: { web: true, node: false },
    permissions: [],
  });
}

describe("plugin persistence startup race", () => {
  it("恢复启动期间安装的插件必须持久化", async () => {
    const store = {
      load: vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return ok(createEmptyPluginStoreData());
      }),
      save: vi.fn(async (_d: PluginStoreData) => ok(undefined)),
    };
    const host = new BrowserAppHost({
      platform: null,
      repository: new InMemoryWorkspaceRepository(),
      mockTransport: true,
      pluginStore: store,
      yieldToMainThread: async () => {},
    });

    const starting = host.startPlugins();
    // 插件存储仍在加载（startPlugins 尚未调用 coordinator.start），用户此时安装插件。
    host.pluginRegistry.register(manifest("installed-during-start"), {
      source: "installed",
    });
    await starting;
    await new Promise((resolve) => setTimeout(resolve, 10));

    const saved = store.save.mock.calls.at(-1)?.[0];
    expect(saved?.plugins.map((p) => p.manifest.id)).toContain(
      "installed-during-start",
    );
  });

  it("插件存储读取失败时，安装持久化明确失败而不是静默丢失", async () => {
    const loadError = createMamepError({
      code: "PLUGIN_STORE_LOAD_FAILED",
      category: "plugin",
      severity: "error",
      retryable: false,
      userMessageKey: "errors.pluginStoreError",
      technicalMessage: "store unreadable",
    });
    const store = {
      load: vi.fn(async () => fail(loadError)),
      save: vi.fn(async (_d: PluginStoreData) => ok(undefined)),
    };
    const host = new BrowserAppHost({
      platform: null,
      repository: new InMemoryWorkspaceRepository(),
      mockTransport: true,
      pluginStore: store,
      yieldToMainThread: async () => {},
    });

    await host.startPlugins();
    const result = await host.flushPlugins();

    expect(result.ok).toBe(false);
    expect(store.save).not.toHaveBeenCalled();
  });
});
