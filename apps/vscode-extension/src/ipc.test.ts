/**
 * VSCode 扩展宿主 RPC 核心单测。
 * 纯函数 + 依赖注入，不依赖 vscode 运行时。
 */
import { describe, expect, it, vi } from "vitest";
import {
  HOST_MESSAGE_PROTOCOL_VERSION,
  vscodeCapabilities,
  type HostRequestMessage,
} from "@mamep2026/platform-api";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import { createEmptyPluginStoreData } from "@mamep2026/plugin-api/host";
import { extractMessageId, handleVscodeInvoke } from "./ipc";
import { request, makeDeps } from "./ipc.test-utils";

describe("handleVscodeInvoke（VSCode 宿主 RPC 分发）", () => {
  it("forwards legacy records, recovery actions and conflict errors", async () => {
    const deps = makeDeps();
    await handleVscodeInvoke(request("workspace-load", {}), deps);
    expect(deps.workspace.load).toHaveBeenCalledWith();
    await handleVscodeInvoke(request("workspace-recovery", { action: "restore" }), deps);
    expect(deps.workspace.recover).toHaveBeenCalledWith("restore");
    vi.mocked(deps.workspace.save).mockResolvedValue(
      fail(
        createMamepError({
          code: "PERSISTENCE_CONFLICT",
          category: "persistence",
          userMessageKey: "errors.persistenceError",
          technicalMessage: "Reload the changed file",
        }),
      ),
    );
    const result = await handleVscodeInvoke(request("workspace-save", { content: "{}" }), deps);
    expect(result).toMatchObject({
      type: "error",
      payload: {
        code: "PERSISTENCE_CONFLICT",
        category: "persistence",
        technicalMessage: "Reload the changed file",
      },
    });
  });
  it("get-capabilities 返回 VSCode 能力矩阵（骨架如实声明）", async () => {
    const result = await handleVscodeInvoke(request("get-capabilities"), makeDeps());
    expect(result).toEqual({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "response",
      messageId: "req-1",
      kind: "get-capabilities",
      ok: true,
      payload: vscodeCapabilities,
    });
  });

  it("get-app-version 返回注入的版本", async () => {
    const result = await handleVscodeInvoke(request("get-app-version"), makeDeps());
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toBe("0.0.0-test");
    }
  });

  it("copy-text-to-clipboard 调用剪贴板写入并返回 ok", async () => {
    const deps = makeDeps();
    const result = await handleVscodeInvoke(
      request("copy-text-to-clipboard", { text: "hi" }),
      deps,
    );
    expect(deps.clipboardWriteText).toHaveBeenCalledWith("hi");
    expect(result.type).toBe("response");
  });

  it("copy-text-to-clipboard 写入失败时返回结构化错误", async () => {
    const deps = makeDeps({
      clipboardWriteText: vi.fn(async () => {
        throw new Error("denied");
      }),
    });
    const result = await handleVscodeInvoke(
      request("copy-text-to-clipboard", { text: "hi" }),
      deps,
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("CLIPBOARD_WRITE_FAILED");
    }
  });

  it("read-text-from-clipboard 返回剪贴板读取值", async () => {
    const result = await handleVscodeInvoke(request("read-text-from-clipboard"), makeDeps());
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toBe("from-clip");
    }
  });

  it("get-color-theme 返回当前颜色主题", async () => {
    const result = await handleVscodeInvoke(
      request("get-color-theme"),
      makeDeps({ colorTheme: () => "light" }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toBe("light");
    }
  });

  it("select-serial-port 返回能力错误（VSCode 不走 Electron 授权选择流程）", async () => {
    const result = await handleVscodeInvoke(
      request("select-serial-port", { portId: "COM3" }),
      makeDeps(),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("SERIAL_UNSUPPORTED");
      expect(result.payload.category).toBe("capability");
    }
  });

  it("debug:get-state 在 dev 时返回宿主状态", async () => {
    const result = await handleVscodeInvoke(request("debug:get-state"), makeDeps());
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toMatchObject({
        platform: "vscode",
        appVersion: "0.0.0-test",
        colorTheme: "dark",
        capabilities: vscodeCapabilities,
        sessionStats: { requestFrames: 0, responseFrames: 0 },
      });
    }
  });

  it("debug:get-state 在非 dev 时禁用", async () => {
    const result = await handleVscodeInvoke(
      request("debug:get-state"),
      makeDeps({ isDev: () => false }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("DEBUG_PROBE_DISABLED");
    }
  });

  it("debug:fake-tcp-drop 在 dev 时返回 dropped 结果（自动重连 e2e 探针，2026-08-30）", async () => {
    const dropFakeTcpClients = vi.fn(() => true);
    const result = await handleVscodeInvoke(
      request("debug:fake-tcp-drop"),
      makeDeps({ dropFakeTcpClients }),
    );
    expect(result.type).toBe("response");
    expect(dropFakeTcpClients).toHaveBeenCalledOnce();
    if (result.type === "response") {
      expect(result.payload).toEqual({ dropped: true });
    }
  });

  it("debug:fake-tcp-drop 在非 dev 时禁用", async () => {
    const result = await handleVscodeInvoke(
      request("debug:fake-tcp-drop"),
      makeDeps({ isDev: () => false }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("DEBUG_PROBE_DISABLED");
    }
  });

  it("save-text-file 转发 Extension Host 落盘并返回 saved 响应（2026-08-28）", async () => {
    const saveTextFile = vi.fn(async () => ok({ saved: true, filePath: "C:\\logs\\comm-log.csv" }));
    const result = await handleVscodeInvoke(
      request("save-text-file", {
        suggestedName: "comm-log-rtu-20260828-102030.csv",
        content: "seq,timestamp\r\n",
        mimeType: "text/csv",
      }),
      makeDeps({ saveTextFile }),
    );
    expect(result.type).toBe("response");
    expect(saveTextFile).toHaveBeenCalledWith({
      suggestedName: "comm-log-rtu-20260828-102030.csv",
      content: "seq,timestamp\r\n",
      mimeType: "text/csv",
    });
    if (result.type === "response") {
      expect(result.payload).toEqual({
        saved: true,
        filePath: "C:\\logs\\comm-log.csv",
      });
    }
  });

  it("save-text-file 用户取消时原样返回 saved:false（非错误）", async () => {
    const saveTextFile = vi.fn(async () => ok({ saved: false, filePath: null }));
    const result = await handleVscodeInvoke(
      request("save-text-file", {
        suggestedName: "comm-log.csv",
        content: "x",
      }),
      makeDeps({ saveTextFile }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({ saved: false, filePath: null });
    }
  });

  it("forwards the CSV filter and returns the selected file name", async () => {
    const file = { content: "Name,Data", fileName: "Motor.csv" };
    const openTextFile = vi.fn(async () => ok(file));
    const result = await handleVscodeInvoke(
      request("open-text-file", { format: "csv", suggestedName: "registers.csv" }),
      makeDeps({ openTextFile }),
    );
    expect(openTextFile).toHaveBeenCalledWith({ format: "csv", suggestedName: "registers.csv" });
    expect(result).toMatchObject({ type: "response", payload: file });
  });

  it("open-text-file 转发 Extension Host 读取并返回 content 响应（2026-08-29）", async () => {
    const openTextFile = vi.fn(async () => ok({ content: '{"schemaVersion":4}' }));
    const result = await handleVscodeInvoke(
      request("open-text-file", { suggestedName: "mamep-workspace.json" }),
      makeDeps({ openTextFile }),
    );
    expect(result.type).toBe("response");
    expect(openTextFile).toHaveBeenCalledWith({
      suggestedName: "mamep-workspace.json",
    });
    if (result.type === "response") {
      expect(result.payload).toEqual({ content: '{"schemaVersion":4}' });
    }
  });

  it("open-text-file 无 suggestedName 时不传 options（2026-08-29）", async () => {
    const openTextFile = vi.fn(async () => ok({ content: null }));
    const result = await handleVscodeInvoke(
      request("open-text-file", {}),
      makeDeps({ openTextFile }),
    );
    expect(result.type).toBe("response");
    expect(openTextFile).toHaveBeenCalledWith(undefined);
    if (result.type === "response") {
      expect(result.payload).toEqual({ content: null });
    }
  });

  it("open-text-file 用户取消时原样返回 content:null（非错误，2026-08-29）", async () => {
    const openTextFile = vi.fn(async () => ok({ content: null }));
    const result = await handleVscodeInvoke(
      request("open-text-file", {}),
      makeDeps({ openTextFile }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({ content: null });
    }
  });

  it("routes workspace requests through the host repository", async () => {
    for (const kind of [
      "workspace-load",
      "workspace-save",
      "workspace-clear",
      "workspace-create-backup",
    ] as const) {
      const result = await handleVscodeInvoke(
        request(kind, kind === "workspace-save" ? { content: "{}" } : {}),
        makeDeps(),
      );
      expect(result.type).toBe("response");
      if (result.type === "error") {
        throw new Error(result.payload.technicalMessage);
      }
    }
  });

  it("plugin-store-load 转发扩展宿主持久化并返回数据", async () => {
    const pluginStore = {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
    };
    const result = await handleVscodeInvoke(
      request("plugin-store-load", {}),
      makeDeps({ pluginStore }),
    );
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
      save: vi.fn(async () => ok(undefined)),
    };
    const result = await handleVscodeInvoke(
      request("plugin-store-load", {}),
      makeDeps({ pluginStore }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("PLUGIN_STORE_LOAD_FAILED");
      expect(result.payload.category).toBe("plugin");
      expect(result.payload.userMessageKey).toBe("errors.pluginStoreError");
    }
  });

  it("plugin-store-recovery / inspect 转发诊断结果", async () => {
    const pluginStore = {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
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
    const result = await handleVscodeInvoke(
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
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
      cleanupUnsupported: vi.fn(async () => ok({ removed: 2 })),
    };
    const onPluginStoreSaved = vi.fn();
    const result = await handleVscodeInvoke(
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
    const result = await handleVscodeInvoke(
      request("plugin-store-recovery", { action: "inspect" }),
      makeDeps({ pluginStore }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("PLUGIN_STORE_RECOVERY_UNAVAILABLE");
    }
  });

  it("拒绝插件消息和错误版本时不会调用模拟仓储", async () => {
    const deps = makeDeps();
    const messages = [
      { type: "plugin-store-save", version: 0 },
      request("plugin-store-save", { data: { schemaVersion: 7, plugins: [] } }),
    ];
    for (const message of messages) {
      const result = await handleVscodeInvoke(message, deps);
      expect(result.type).toBe("error");
    }
    expect(deps.pluginStore?.save).not.toHaveBeenCalled();
    expect(deps.workspace.save).not.toHaveBeenCalled();
    expect(deps.workspace.createBackup).not.toHaveBeenCalled();
  });

  it("plugin-store-save 转发载荷给扩展宿主持久化", async () => {
    const pluginStore = {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
    };
    const data = {
      schemaVersion: 0,
      plugins: [
        {
          manifest: {
            id: "installed-a",
            name: "Installed A",
            version: "1.0.0",
            apiVersion: "0.0",
            description: "A user-installed plugin",
            requiredCapabilities: [],
            platform: { web: true, node: false },
            permissions: [],
            contributes: { panels: [] },
          },
          enabled: true,
        },
      ],
    };
    const result = await handleVscodeInvoke(
      request("plugin-store-save", { data }),
      makeDeps({ pluginStore }),
    );
    expect(result.type).toBe("response");
    expect(pluginStore.save).toHaveBeenCalledWith(data);
  });

  it("plugin-store-save 成功 → 触发宿主侧插件执行面同步", async () => {
    const pluginStore = {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
    };
    const onPluginStoreSaved = vi.fn();
    const result = await handleVscodeInvoke(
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
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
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
    const result = await handleVscodeInvoke(
      request("plugin-store-save", {
        data: { schemaVersion: 0, plugins: [] },
      }),
      makeDeps({ pluginStore, onPluginStoreSaved }),
    );
    expect(result.type).toBe("error");
    expect(onPluginStoreSaved).not.toHaveBeenCalled();
  });

  it("拒绝未知 kind（不允许任意方法名调用）", async () => {
    const result = await handleVscodeInvoke(
      {
        protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
        type: "request",
        messageId: "req-unknown",
        kind: "execute-arbitrary-command",
        payload: {},
      },
      makeDeps(),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_INVALID");
    }
  });

  it("plugin runtime kinds → PLUGIN_RUNTIME_NOT_AVAILABLE", async () => {
    const cases: Array<{
      kind: HostRequestMessage["kind"];
      payload: Record<string, unknown>;
    }> = [
      { kind: "plugin-runtime-load", payload: { pluginId: "demo" } },
      { kind: "plugin-runtime-unload", payload: { pluginId: "demo" } },
      { kind: "plugin-rpc", payload: { pluginId: "demo", method: "ping" } },
      { kind: "plugin-contribution-query", payload: {} },
    ];
    for (const c of cases) {
      const result = await handleVscodeInvoke(request(c.kind, c.payload), makeDeps());
      expect(result.type).toBe("error");
      if (result.type === "error") {
        expect(result.payload.code).toBe("PLUGIN_RUNTIME_NOT_AVAILABLE");
        expect(result.payload.category).toBe("plugin");
      }
    }
  });

  it("拒绝非法 payload（缺失必填字段）", async () => {
    const result = await handleVscodeInvoke(request("copy-text-to-clipboard", {}), makeDeps());
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_INVALID");
    }
  });

  it("拒绝非 request 类型消息", async () => {
    const result = await handleVscodeInvoke(
      {
        protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
        type: "event",
        messageId: "evt-1",
        kind: "color-theme-changed",
        payload: { theme: "dark" },
      },
      makeDeps(),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_INVALID");
    }
  });

  it("extractMessageId 从不完整消息中提取 id", () => {
    expect(extractMessageId({ messageId: "abc" })).toBe("abc");
    expect(extractMessageId({})).toBe("");
    expect(extractMessageId(null)).toBe("");
    expect(extractMessageId("nope")).toBe("");
  });
});
