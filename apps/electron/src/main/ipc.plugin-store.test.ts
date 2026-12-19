import { describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, createMamepError, fail, ok } from "@mamep2026/domain";
import { serializeWorkspace } from "@mamep2026/workspace";
import { createEmptyPluginStoreData } from "@mamep2026/plugin-api/host";
import { type HostRequestMessage } from "@mamep2026/platform-api";
import { extractMessageId, handleRequest } from "./ipc";
import { request, makeWorkspaceRepo, makeDeps } from "./ipc.test-utils";

describe("plugin-store kinds（2026-08-30，插件安装入口）", () => {
  const manifestPayload = {
    id: "installed-a",
    name: "Installed A",
    version: "1.0.0",
    apiVersion: "0.0",
    description: "A user-installed plugin",
    platform: { web: true, node: false },
    permissions: ["ui-contribution"],
    contributes: { panels: [] },
  };

  function makePluginStore() {
    return {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
      inspectUnsupported: vi.fn(async () => ok([])),
      cleanupUnsupported: vi.fn(async () => ok({ removed: 0 })),
    };
  }

  it("plugin-store-load 转发主进程插件存储并返回数据", async () => {
    const pluginStore = makePluginStore();
    const result = await handleRequest(request("plugin-store-load", {}), makeDeps({ pluginStore }));
    expect(result.type).toBe("response");
    expect(pluginStore.load).toHaveBeenCalled();
    if (result.type === "response") {
      expect(result.payload).toEqual({
        schemaVersion: 0,
        plugins: [],
      });
    }
  });

  it("plugin-store-load 失败时错误投影 category/userMessageKey 原样往返", async () => {
    const pluginStore = {
      ...makePluginStore(),
      load: vi.fn(async () =>
        fail(
          createMamepError({
            code: "PLUGIN_STORE_LOAD_FAILED",
            category: "plugin",
            userMessageKey: "errors.pluginStoreError",
            technicalMessage: "boom",
          }),
        ),
      ),
    };
    const result = await handleRequest(request("plugin-store-load", {}), makeDeps({ pluginStore }));
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("PLUGIN_STORE_LOAD_FAILED");
      expect(result.payload.category).toBe("plugin");
      expect(result.payload.userMessageKey).toBe("errors.pluginStoreError");
    }
  });

  it("plugin-store-save 转发载荷给主进程插件存储", async () => {
    const pluginStore = makePluginStore();
    const data = {
      schemaVersion: 0,
      plugins: [{ manifest: manifestPayload, enabled: true }],
    };
    const result = await handleRequest(
      request("plugin-store-save", { data }),
      makeDeps({ pluginStore }),
    );
    expect(result.type).toBe("response");
    expect(pluginStore.save).toHaveBeenCalledWith(data);
  });

  it("plugin-store-save 成功 → 触发宿主侧插件执行面同步", async () => {
    const pluginStore = makePluginStore();
    const onPluginStoreSaved = vi.fn();
    const result = await handleRequest(
      request("plugin-store-save", {
        data: { schemaVersion: 0, plugins: [] },
      }),
      makeDeps({ pluginStore, onPluginStoreSaved }),
    );
    expect(result.type).toBe("response");
    expect(onPluginStoreSaved).toHaveBeenCalledTimes(1);
  });

  it("plugin-store-save 失败 → 不触发宿主侧插件同步", async () => {
    const pluginStore = {
      ...makePluginStore(),
      save: vi.fn(async () =>
        fail(
          createMamepError({
            code: "PLUGIN_STORE_WRITE_FAILED",
            category: "plugin",
            userMessageKey: "errors.pluginStoreError",
            technicalMessage: "boom",
          }),
        ),
      ),
    };
    const onPluginStoreSaved = vi.fn();
    const result = await handleRequest(
      request("plugin-store-save", {
        data: { schemaVersion: 0, plugins: [] },
      }),
      makeDeps({ pluginStore, onPluginStoreSaved }),
    );
    expect(result.type).toBe("error");
    expect(onPluginStoreSaved).not.toHaveBeenCalled();
  });

  it("plugin-store-save 失败时错误投影 category/userMessageKey 原样往返", async () => {
    const pluginStore = {
      ...makePluginStore(),
      save: vi.fn(async () =>
        fail(
          createMamepError({
            code: "PLUGIN_STORE_WRITE_FAILED",
            category: "plugin",
            userMessageKey: "errors.pluginStoreError",
            technicalMessage: "boom",
          }),
        ),
      ),
    };
    const result = await handleRequest(
      request("plugin-store-save", {
        data: { schemaVersion: 0, plugins: [] },
      }),
      makeDeps({ pluginStore }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("PLUGIN_STORE_WRITE_FAILED");
      expect(result.payload.category).toBe("plugin");
    }
  });

  it("plugin-store-recovery / inspect 转发诊断结果", async () => {
    const pluginStore = {
      ...makePluginStore(),
      inspectUnsupported: vi.fn(async () =>
        ok([
          {
            pluginId: "old-api",
            index: 0,
            errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
            message: "apiVersion differs",
          },
        ]),
      ),
    };
    const result = await handleRequest(
      request("plugin-store-recovery", { action: "inspect" }),
      makeDeps({ pluginStore }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({
        unsupported: [
          {
            pluginId: "old-api",
            index: 0,
            errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
            message: "apiVersion differs",
          },
        ],
      });
    }
  });

  it("plugin-store-recovery / cleanup 清理后触发宿主插件同步", async () => {
    const pluginStore = {
      ...makePluginStore(),
      cleanupUnsupported: vi.fn(async () => ok({ removed: 2 })),
    };
    const onPluginStoreSaved = vi.fn();
    const result = await handleRequest(
      request("plugin-store-recovery", { action: "cleanup" }),
      makeDeps({ pluginStore, onPluginStoreSaved }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({ removed: 2 });
    }
    expect(onPluginStoreSaved).toHaveBeenCalledTimes(1);
  });

  it("plugin-store-recovery 在存储未实现恢复能力时返回能力错误", async () => {
    const pluginStore = {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
    };
    const result = await handleRequest(
      request("plugin-store-recovery", { action: "inspect" }),
      makeDeps({ pluginStore }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("PLUGIN_STORE_RECOVERY_UNAVAILABLE");
    }
  });
});

describe("plugin runtime kinds", () => {
  it("plugin-runtime-load/unload/rpc/contribution-query → PLUGIN_RUNTIME_NOT_AVAILABLE", async () => {
    const cases: Array<{
      kind: HostRequestMessage["kind"];
      payload: Record<string, unknown>;
    }> = [
      { kind: "plugin-runtime-load", payload: { pluginId: "demo" } },
      { kind: "plugin-runtime-unload", payload: { pluginId: "demo" } },
      {
        kind: "plugin-rpc",
        payload: { pluginId: "demo", method: "ping" },
      },
      { kind: "plugin-contribution-query", payload: {} },
    ];
    for (const c of cases) {
      const result = await handleRequest(request(c.kind, c.payload), makeDeps());
      expect(result.type).toBe("error");
      if (result.type === "error") {
        expect(result.payload.code).toBe("PLUGIN_RUNTIME_NOT_AVAILABLE");
        expect(result.payload.category).toBe("plugin");
      }
    }
  });
});

describe("extractMessageId", () => {
  it("非对象返回空串", () => {
    expect(extractMessageId(null)).toBe("");
    expect(extractMessageId(42)).toBe("");
  });

  it("提取合法 messageId", () => {
    expect(extractMessageId({ messageId: "abc" })).toBe("abc");
    expect(extractMessageId({ messageId: "" })).toBe("");
    expect(extractMessageId({ messageId: 123 })).toBe("");
  });
});

describe("workspace recovery IPC", () => {
  it("exports without restoring and returns the confirmed workspace only on restore", async () => {
    const workspace = createEmptyWorkspace();
    const recover = vi.fn(async () => ok(workspace));
    const exportRecovery = vi.fn(async () => ok("original envelope"));
    const deps = makeDeps({
      workspace: { ...makeWorkspaceRepo(), recover, exportRecovery },
    });
    const exported = await handleRequest(request("workspace-recovery", { action: "export" }), deps);
    expect(exported).toMatchObject({
      type: "response",
      payload: { content: "original envelope" },
    });
    expect(recover).not.toHaveBeenCalled();
    const restored = await handleRequest(
      request("workspace-recovery", { action: "restore" }),
      deps,
    );
    expect(restored).toMatchObject({
      type: "response",
      payload: { content: serializeWorkspace(workspace) },
    });
    expect(recover).toHaveBeenCalledTimes(1);
  });
});

describe("host plugin synchronization", () => {
  it("does not acknowledge a save before host synchronization finishes", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onPluginStoreSaved = vi.fn(() => gate);
    let done = false;
    const response = handleRequest(
      request("plugin-store-save", { data: { schemaVersion: 0, plugins: [] } }),
      makeDeps({ onPluginStoreSaved }),
    ).then((result) => {
      done = true;
      return result;
    });
    await vi.waitFor(() => expect(onPluginStoreSaved).toHaveBeenCalledOnce());
    expect(done).toBe(false);
    release();
    expect((await response).type).toBe("response");
  });

  it("returns snapshots and passes only the requested plugin ID to reload", async () => {
    const snapshot = {
      schemaVersion: 0 as const,
      revision: 4,
      plugins: [],
      error: null,
    };
    const hostPluginState = vi.fn(async () => snapshot);
    const reloadHostPlugin = vi.fn(async () => ({ ...snapshot, revision: 5 }));
    const deps = makeDeps({ hostPluginState, reloadHostPlugin });
    const state = await handleRequest(request("plugin-host-state"), deps);
    expect(state).toMatchObject({ type: "response", payload: snapshot });
    const reloaded = await handleRequest(
      request("plugin-host-reload", { pluginId: "broken-plugin" }),
      deps,
    );
    expect(reloadHostPlugin).toHaveBeenCalledWith("broken-plugin");
    expect(reloaded).toMatchObject({
      type: "response",
      payload: { revision: 5 },
    });
  });
});
