/**
 * VSCode 扩展宿主 RPC 核心单测（docs/AGENTS.md §23：未知 kind 拒绝、输入校验、探针禁用）。
 * 纯函数 + 依赖注入，不依赖 vscode 运行时。
 */
import { describe, expect, it, vi } from "vitest";
import {
  HOST_MESSAGE_PROTOCOL_VERSION,
  vscodeCapabilities,
  type HostRequestMessage,
} from "@mamep2026/platform-api";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import type { ConnectionState } from "@mamep2026/communication";
import { createEmptyPluginStoreData } from "@mamep2026/plugin-api";
import {
  extractMessageId,
  handleVscodeInvoke,
  okResponse,
  type IpcDeps,
  type VscodeSessionLike,
} from "./ipc";
import { parseHostMessage } from "@mamep2026/platform-api";

function request(
  kind: HostRequestMessage["kind"],
  payload: Record<string, unknown> = {},
  messageId = "req-1",
): HostRequestMessage {
  // 测试夹具：payload 形状按 kind 由调用方保证，handleVscodeInvoke 内部会经 Zod 校验。
  return {
    protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
    type: "request",
    messageId,
    kind,
    payload,
  } as HostRequestMessage;
}

function makeSession(
  overrides: Partial<VscodeSessionLike> = {},
): VscodeSessionLike {
  return {
    enumerateSerialPorts: vi.fn(async () => ok([])),
    connect: vi.fn(async () => ok(undefined)),
    connectTcp: vi.fn(async () => ok(undefined)),
    disconnect: vi.fn(async () => ok(undefined)),
    getConnectionState: vi.fn(() => "disconnected" as ConnectionState),
    setSlaveAddress: vi.fn(),
    setUnitId: vi.fn(),
    setAddressTransform: vi.fn(),
    readRow: vi.fn(async () => ok(0x1234)),
    writeRow: vi.fn(async () =>
      ok({ kind: "write-succeeded-no-verify" as const }),
    ),
    readAllRows: vi.fn(() => ({
      promise: Promise.resolve(
        ok({
          batchId: "b-1",
          totalRows: 1,
          eligibleRows: 1,
          successCount: 1,
          failureCount: 0,
          skippedCount: 0,
          cancelledCount: 0,
          startedAt: 0,
          completedAt: 1,
          durationMs: 1,
        }),
      ),
      cancel: vi.fn(),
    })),
    cancelBatch: vi.fn(),
    updatePollingTargets: vi.fn(),
    startPolling: vi.fn(),
    stopPolling: vi.fn(),
    traceStart: vi.fn(),
    traceStop: vi.fn(),
    dispose: vi.fn(async () => undefined),
    ...overrides,
  };
}

function makeDeps(overrides: Partial<IpcDeps> = {}): IpcDeps {
  return {
    workspace: {
      load: vi.fn(async () => ok({ content: "{}", recoveryInfo: null })),
      save: vi.fn(async () => ok(null)),
      clear: vi.fn(async () => ok(null)),
      createBackup: vi.fn(async () => ok(null)),
      recover: vi.fn(async () => ok({ content: "{}", recoveryInfo: null })),
    },
    appVersion: () => "0.0.0-test",
    capabilities: () => vscodeCapabilities,
    colorTheme: () => "dark",
    isDev: () => true,
    dropFakeTcpClients: () => false,
    clipboardWriteText: vi.fn(async () => undefined),
    clipboardReadText: vi.fn(async () => "from-clip"),
    session: makeSession(),
    sessionStats: () => ({ requestFrames: 0, responseFrames: 0 }),
    saveTextFile: vi.fn(async () =>
      ok({ saved: true, filePath: "C:\\logs\\comm-log.csv" }),
    ),
    openTextFile: vi.fn(async () => ok({ content: null })),
    pluginStore: {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
    },
    ...overrides,
  };
}

describe("handleVscodeInvoke（VSCode 宿主 RPC 分发）", () => {
  it("forwards legacy records, recovery actions and conflict errors", async () => {
    const deps = makeDeps();
    await handleVscodeInvoke(request("workspace-load", {}), deps);
    expect(deps.workspace.load).toHaveBeenCalledWith();
    await handleVscodeInvoke(
      request("workspace-recovery", { action: "restore" }),
      deps,
    );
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
    const result = await handleVscodeInvoke(
      request("workspace-save", { content: "{}" }),
      deps,
    );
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
    const result = await handleVscodeInvoke(
      request("get-capabilities"),
      makeDeps(),
    );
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
    const result = await handleVscodeInvoke(
      request("get-app-version"),
      makeDeps(),
    );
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
    const result = await handleVscodeInvoke(
      request("read-text-from-clipboard"),
      makeDeps(),
    );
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
    const result = await handleVscodeInvoke(
      request("debug:get-state"),
      makeDeps(),
    );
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
    const saveTextFile = vi.fn(async () =>
      ok({ saved: true, filePath: "C:\\logs\\comm-log.csv" }),
    );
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
    const saveTextFile = vi.fn(async () =>
      ok({ saved: false, filePath: null }),
    );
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

  it("open-text-file 转发 Extension Host 读取并返回 content 响应（2026-08-29）", async () => {
    const openTextFile = vi.fn(async () =>
      ok({ content: '{"schemaVersion":4}' }),
    );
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

  it("plugin-store-load 转发扩展宿主持久化并返回数据（2026-08-30，ADR-038）", async () => {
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

  it("plugin-store-save 成功 → 触发宿主侧插件执行面同步（ADR-055）", async () => {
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

  it("plugin runtime kinds → PLUGIN_RUNTIME_NOT_AVAILABLE（2026-08-31，ADR-039）", async () => {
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
      const result = await handleVscodeInvoke(
        request(c.kind, c.payload),
        makeDeps(),
      );
      expect(result.type).toBe("error");
      if (result.type === "error") {
        expect(result.payload.code).toBe("PLUGIN_RUNTIME_NOT_AVAILABLE");
        expect(result.payload.category).toBe("plugin");
      }
    }
  });

  it("拒绝非法 payload（缺失必填字段）", async () => {
    const result = await handleVscodeInvoke(
      request("copy-text-to-clipboard", {}),
      makeDeps(),
    );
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

describe("RTU 会话 kind（VSCode 接线，2026-08-23）", () => {
  const profile = {
    id: "conn-1",
    name: "RTU",
    protocol: "rtu",
    baudRate: 9600,
    dataBits: 8,
    stopBits: 1,
    parity: "none",
    flowControl: "off",
    requestTimeoutMs: 1000,
    retryCount: 1,
    recentPortHint: null,
  };

  const row = {
    rowId: "row-1",
    order: 1,
    name: "",
    comment: "",
    addressDraft: "",
    addressValue: { value: 0x1000 },
    dataType: "hex",
    pollingEnabled: false,
    cellText: "",
    registerValues: null,
    createdAt: 0,
    updatedAt: 0,
  };

  it("serial-enumerate 返回端口列表", async () => {
    const session = makeSession({
      enumerateSerialPorts: vi.fn(async () =>
        ok([{ portId: "COM4", label: "Fake (COM4)" }]),
      ),
    });
    const result = await handleVscodeInvoke(
      request("serial-enumerate"),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual([
        { portId: "COM4", label: "Fake (COM4)" },
      ]);
    }
  });

  it("session-connect 重建 profile 并调用 connect", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-connect", {
        portId: "COM4",
        profile,
        slaveAddress: 1,
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.connect).toHaveBeenCalledWith(
      "COM4",
      expect.objectContaining({
        id: "conn-1",
        protocol: "rtu",
        baudRate: 9600,
      }),
      1,
      undefined,
    );
  });

  it("session-connect 透传 protocol 到 connect options", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-connect", {
        portId: "COM4",
        profile,
        slaveAddress: 1,
        protocol: "modbus-basic-tables:coil",
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.connect).toHaveBeenCalledWith(
      "COM4",
      expect.objectContaining({
        id: "conn-1",
        protocol: "rtu",
        baudRate: 9600,
      }),
      1,
      { protocol: "modbus-basic-tables:coil" },
    );
  });

  it("session-connect 失败时返回结构化错误", async () => {
    const session = makeSession({
      connect: vi.fn(async () =>
        fail(
          createMamepError({
            code: "SERIAL_PORT_IN_USE",
            category: "transport",
            retryable: false,
            userMessageKey: "errors.serialPortInUse",
            technicalMessage: "in use",
          }),
        ),
      ),
    });
    const result = await handleVscodeInvoke(
      request("session-connect", { portId: "COM4", profile, slaveAddress: 1 }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("SERIAL_PORT_IN_USE");
    }
  });

  it("session-read-row 重建 row 并返回数值", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-read-row", {
        row,
        route: { unitAddress: 1, protocol: "rtu" },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") expect(result.payload).toBe(0x1234);
    expect(session.readRow).toHaveBeenCalledWith(
      expect.objectContaining({ rowId: "row-1", dataType: "hex" }),
      { unitAddress: 1, protocol: "rtu" },
    );
  });

  it("session-write-row 返回 WriteOutcome payload", async () => {
    const result = await handleVscodeInvoke(
      request("session-write-row", {
        row,
        route: { unitAddress: 1, protocol: "rtu" },
      }),
      makeDeps(),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({ kind: "write-succeeded-no-verify" });
    }
  });

  it("session-write-row 携带 writeVerify 转发给会话 writeRow（2026-08-26）", async () => {
    const session = makeSession({
      writeRow: vi.fn(async () =>
        ok({
          kind: "write-succeeded-verify-mismatched" as const,
          expectedValues: [0x1234],
          readValues: [0x5678],
        }),
      ),
    });
    const result = await handleVscodeInvoke(
      request("session-write-row", {
        row,
        writeVerify: { mode: "delayed", delayMs: 200 },
        route: { unitAddress: 1, protocol: "rtu" },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.writeRow).toHaveBeenCalledWith(
      expect.objectContaining({ rowId: "row-1" }),
      { writeVerify: { mode: "delayed", delayMs: 200 } },
      { unitAddress: 1, protocol: "rtu" },
    );
    if (result.type === "response") {
      expect(result.payload).toEqual({
        kind: "write-succeeded-verify-mismatched",
        expectedValues: [0x1234],
        readValues: [0x5678],
      });
    }
  });

  it("session-batch-read 携带 batchId 调用 readAllRows 并返回汇总（行结果走 poll-result 事件）", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-batch-read", {
        batchId: "batch-abc",
        rows: [{ key: "a", sheetId: "sheet-a", address: 1 }],
        route: { unitAddress: 1, protocol: "rtu" },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.readAllRows).toHaveBeenCalledWith(
      [{ key: "a", sheetId: "sheet-a", address: 1 }],
      "batch-abc",
      { unitAddress: 1, protocol: "rtu" },
    );
    if (result.type === "response") {
      expect(result.payload).toMatchObject({
        summary: { batchId: "b-1", successCount: 1 },
      });
    }
  });

  it("session-batch-cancel 按 batchId 调用 cancelBatch", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-batch-cancel", { batchId: "batch-abc" }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.cancelBatch).toHaveBeenCalledWith("batch-abc");
  });

  it("session-get-state 返回连接状态", async () => {
    const session = makeSession({
      getConnectionState: vi.fn(() => "connected" as ConnectionState),
    });
    const result = await handleVscodeInvoke(
      request("session-get-state"),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({ connectionState: "connected" });
    }
  });

  it("session-set-slave-address 调用 setSlaveAddress", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-set-slave-address", { slave: 7 }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.setSlaveAddress).toHaveBeenCalledWith(7);
  });

  it("session-set-unit-id 调用 setUnitId（TCP Unit ID 会话内动态修改，2026-08-25）", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-set-unit-id", { unitId: 9 }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.setUnitId).toHaveBeenCalledWith(9);
  });

  it("session-trace-start 调用 traceStart", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-trace-start", {
        key: "k",
        address: 1,
        speedMs: 100,
        route: { unitAddress: 1, protocol: "rtu" },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.traceStart).toHaveBeenCalledWith(
      "k",
      1,
      100,
      undefined,
      {
        unitAddress: 1,
        protocol: "rtu",
      },
      undefined,
    );
  });

  it("forwards trace identity without replacing its generation", async () => {
    const session = makeSession();
    const identity = { sheetId: "sheet-1", rowId: "row-1", generation: 42 };
    const route = { unitAddress: 7, protocol: "rtu" };
    const result = await handleVscodeInvoke(
      request("session-trace-start", {
        key: "row-1",
        address: 100,
        quantity: 2,
        speedMs: 200,
        route,
        identity,
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.traceStart).toHaveBeenCalledWith(
      "row-1",
      100,
      200,
      2,
      route,
      identity,
    );
  });

  it("会话操作抛异常时返回 SESSION_INTERNAL_ERROR", async () => {
    const session = makeSession({
      readRow: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const result = await handleVscodeInvoke(
      request("session-read-row", {
        row,
        route: { unitAddress: 1, protocol: "rtu" },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("SESSION_INTERNAL_ERROR");
    }
  });
});

describe("TCP 会话 kind（2026-08-23 两端 TCP 接线）", () => {
  const tcpProfile = {
    id: "conn-tcp-1",
    name: "PLC",
    protocol: "tcp",
    host: "192.168.1.10",
    port: 502,
    unitId: 0,
    connectTimeoutMs: 5000,
    requestTimeoutMs: 1000,
    retryCount: 1,
    autoReconnect: false,
  };

  it("session-tcp-connect 重建 TCP profile 并调用 connectTcp", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-tcp-connect", { profile: tcpProfile }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.connectTcp).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "conn-tcp-1",
        protocol: "tcp",
        host: "192.168.1.10",
        port: 502,
      }),
    );
  });

  it("session-tcp-connect 失败时返回结构化错误", async () => {
    const session = makeSession({
      connectTcp: vi.fn(async () =>
        fail(
          createMamepError({
            code: "TCP_CONNECTION_FAILED",
            category: "connection",
            retryable: true,
            userMessageKey: "errors.tcpConnectionFailed",
            technicalMessage: "refused",
          }),
        ),
      ),
    });
    const result = await handleVscodeInvoke(
      request("session-tcp-connect", { profile: tcpProfile }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("TCP_CONNECTION_FAILED");
    }
  });

  it("session-tcp-connect 拒绝非 TCP profile", async () => {
    const result = await handleVscodeInvoke(
      request("session-tcp-connect", {
        profile: { ...tcpProfile, protocol: "rtu" },
      }),
      makeDeps(),
    );
    expect(result.type).toBe("error");
  });
});

describe("okResponse 序列化归一化（2026-08-23 连接卡死根因修复）", () => {
  it("undefined payload 归一为 null（postMessage 结构化克隆会丢弃 undefined 属性）", () => {
    const reply = okResponse(request("session-connect"), undefined);
    expect(reply.payload).toBeNull();
  });

  it("null payload 原样保留", () => {
    const reply = okResponse(request("session-connect"), null);
    expect(reply.payload).toBeNull();
  });

  it("模拟结构化克隆后的 response 仍能通过接收端 hostResponseSchema 校验", () => {
    // 回归保护：Result<void> 的 value=undefined → okResponse 归一为 null；
    // 即使序列化边界丢 undefined 属性，克隆后 envelope 仍可被 parseHostMessage 接受。
    const reply = okResponse(request("session-connect"), undefined);
    const cloned = JSON.parse(JSON.stringify(reply));
    const parsed = parseHostMessage(cloned);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.payload).toBeNull();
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
    const response = handleVscodeInvoke(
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
    const state = await handleVscodeInvoke(request("plugin-host-state"), deps);
    expect(state).toMatchObject({ type: "response", payload: snapshot });
    const reloaded = await handleVscodeInvoke(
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
