/**
 * 装配编排测试（node 环境；不依赖 React / store / DOM）。
 *
 * 覆盖（对应「按运行时平台动态 import 宿主」的回归防线）：
 * - 按平台加载工厂，透传上下文 / 桥 / 取消信号；
 * - 成功路径的接线与启动顺序（插件 → 注入解析器 → 注册 host → 订阅 → 加载工作区）；
 * - 装配失败兜底：提示 `messages.hostLoadFailed` + 失败态，且不接线、不抛；
 * - **取消竞态**：pending 期间与「工厂已构造后」取消均不得接线，已构造的 host 立即释放
 *   （旧 host 残留订阅会导致通信日志重复投递已修 bug 的防护）；
 * - visibilitychange：隐藏时挂起后台并 flush，abort 时退订并释放。
 */
import { describe, expect, it, vi } from "vitest";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PluginRegistry,
} from "@mamep2026/plugin-api/host";
import {
  browserCapabilities,
  createEmptyWorkspace,
  createMamepError,
  RegisterAddress,
} from "@mamep2026/domain";
import type { PollResultEvent, RegisterSheet } from "@mamep2026/domain";
import { RegisterTableService } from "@mamep2026/register-table";
import type { FullFrameCodec } from "@mamep2026/communication";
import type { AppHost, HostStatus } from "@mamep2026/ui";
import {
  startAppHost,
  type HostAssemblyDeps,
  type HostAssemblySinks,
  type PlatformHostFactory,
  type VisibilityDocument,
} from "./host-assembly";
import { createPlatformHostContext } from "./platform-context";

type PollResultListener = (event: PollResultEvent) => void;

/**
 * 最小 host 测试替身：只实现装配编排实际调用的成员（`asHost` 一次断言补齐 `AppHost`
 * 接口——仅测试替身如此，生产代码不得绕过类型）。
 */
function makeFakeHost(
  options: { isMockMode?: boolean; backgroundLifecycle?: boolean } = {},
) {
  const pollResultListeners: PollResultListener[] = [];
  const host = {
    pluginRegistry: new PluginRegistry(),
    capabilities: {
      ...browserCapabilities,
      backgroundLifecycle: options.backgroundLifecycle ?? true,
    },
    isMockMode: options.isMockMode ?? false,
    startPlugins: vi.fn(async () => undefined),
    subscribeCommLog: vi.fn(() => () => undefined),
    subscribeMessage: vi.fn(() => () => undefined),
    subscribeSaveStatus: vi.fn(() => () => undefined),
    subscribeConnectionState: vi.fn(() => () => undefined),
    subscribePollResult: vi.fn((listener: PollResultListener) => {
      pollResultListeners.push(listener);
      return () => undefined;
    }),
    getCommProperties: vi.fn(() => ({
      protocol: "rtu" as const,
      portLabel: null,
      unitId: null,
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      flowControl: "off" as const,
      timeoutMs: 1000,
      retryCount: 1,
      connectionState: "disconnected" as const,
    })),
    loadWorkspace: vi.fn(async () => ({
      ok: true as const,
      value: createEmptyWorkspace(),
    })),
    getWorkspaceRecoveryInfo: vi.fn(() => null),
    connect: vi.fn(async () => ({ ok: true as const, value: undefined })),
    setBackgroundSuspended: vi.fn(),
    flush: vi.fn(async () => ({ ok: true as const, value: undefined })),
    dispose: vi.fn(async () => undefined),
  };
  return { host, pollResultListeners };
}

type FakeHost = ReturnType<typeof makeFakeHost>["host"];

function asHost(host: FakeHost): AppHost {
  return host as unknown as AppHost;
}

function makeSinks(): HostAssemblySinks {
  return {
    setHostStatus: vi.fn(),
    setPluginsReady: vi.fn(),
    setHost: vi.fn(),
    setActiveHost: vi.fn(),
    setSystemTheme: vi.fn(),
    setDataTypeResolver: vi.fn(),
    setAddressAliasResolver: vi.fn(),
    setWorkspace: vi.fn(),
    setLoaded: vi.fn(),
    setConnectionModalOpen: vi.fn(),
    setSaveStatus: vi.fn(),
    setConnectionState: vi.fn(),
    setWorkspaceRecovery: vi.fn(),
    appendMessage: vi.fn(),
    appendCommLog: vi.fn(),
    recordPollResult: vi.fn(),
    updateRow: vi.fn(),
    getWorkspaceSheets: vi.fn(() => []),
  };
}

const noopDocument: VisibilityDocument = {
  visibilityState: "visible",
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

function makeDeps(overrides: Partial<HostAssemblyDeps> = {}): HostAssemblyDeps {
  return {
    platform: "electron",
    context: createPlatformHostContext({
      mockTransport: false,
      compatibilityEnv: { serial: undefined, isSecureContext: true },
    }),
    sinks: makeSinks(),
    bridge: undefined,
    documentRef: noopDocument,
    // 单测中把「首屏后」压缩为一个微任务，避免依赖真实帧；专门的就绪门用例
    // 会覆盖为手动调度，以断言插件恢复确实晚于 ready。
    scheduleAfterPaint: (task) => {
      queueMicrotask(task);
      return () => undefined;
    },
    ...overrides,
  };
}

function makeSheetWithRow(slaveAddress: number): RegisterSheet {
  const row = RegisterTableService.createRow();
  const address = RegisterAddress.create(1);
  if (address.ok) row.addressValue = address.value;
  return {
    sheetId: "sheet-a" as never,
    name: "Sheet A",
    type: "holding-register",
    order: 0,
    open: true,
    slaveAddress,
    rows: [row],
    registerRadix: "dec",
    columnWidths: {},
    columnOrder: null,
    writeVerify: { mode: "off", delayMs: null },
    addressTransform: null,
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Codec stub: the wiring test only needs the protocol id and layout; no frame is ever exchanged. */
const scalarTableCodec: FullFrameCodec = {
  protocolId: "scalar-table",
  transport: "rtu",
  addressLayout: {
    bits: 32,
    stride: 1,
    padShortHex: true,
    scalarTypes: [{ type: "int8", label: "CHAR" }],
  },
  encodeRead: () => {
    throw new Error("not exercised by this wiring test");
  },
  encodeWrite: () => {
    throw new Error("not exercised by this wiring test");
  },
  decodeResponse: () => {
    throw new Error("not exercised by this wiring test");
  },
  parserFactory: () => {
    throw new Error("not exercised by this wiring test");
  },
  expectedLength: () => ({ normal: 0, exception: 0 }),
};

describe("startAppHost", () => {
  it("refreshes the active formatter view when a plugin is disabled or removed", async () => {
    const { host } = makeFakeHost();
    const contributions = new ContributionPointRegistry();
    for (const point of BUILTIN_CONTRIBUTION_POINTS)
      contributions.registerPoint(point);
    const deps = makeDeps({ loadHostFactory: async () => () => asHost(host) });
    host.pluginRegistry = new PluginRegistry({
      contributionRegistry: contributions,
      syncRegistries: {
        ...deps.context.syncRegistries,
        dataType: deps.context.dataTypeResolver,
      },
    });
    expect(
      host.pluginRegistry.register(
        {
          id: "example-word",
          name: "Word",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Fixture formatter",
          requiredCapabilities: [],
          platform: { web: true, node: false },
          permissions: ["ui-contribution"],
          contributes: {
            dataTypes: [{ id: "word", titleKey: "example.word" }],
          },
        },
        {
          source: "installed",
          runtime: {
            activate(ctx) {
              ctx.registries.dataType.register("word", {
                unitCount: 1,
                parse: () => ({ ok: true, value: { units: [1] } }),
                format: (units) => String(units[0]),
              });
            },
          },
        },
      ).ok,
    ).toBe(true);
    const controller = new AbortController();
    await startAppHost(deps, controller.signal);
    const latestResolver = () =>
      vi.mocked(deps.sinks.setDataTypeResolver).mock.lastCall?.[0];
    expect(latestResolver()?.isKnown("example-word:word")).toBe(true);
    await host.pluginRegistry.setEnabled("example-word", false);
    expect(deps.context.dataTypeResolver.isKnown("example-word:word")).toBe(false);
    expect(latestResolver()?.isKnown("example-word:word")).toBe(false);
    await host.pluginRegistry.setEnabled("example-word", true);
    expect(latestResolver()?.isKnown("example-word:word")).toBe(true);
    expect(host.pluginRegistry.unregister("example-word").ok).toBe(true);
    expect(latestResolver()?.list()).toEqual([]);
    controller.abort();
  });

  it("exposes scalar types declared by an active table type without a dataType contribution", async () => {
    const { host } = makeFakeHost();
    const contributions = new ContributionPointRegistry();
    for (const point of BUILTIN_CONTRIBUTION_POINTS)
      contributions.registerPoint(point);
    const deps = makeDeps({ loadHostFactory: async () => () => asHost(host) });
    host.pluginRegistry = new PluginRegistry({
      contributionRegistry: contributions,
      syncRegistries: {
        ...deps.context.syncRegistries,
        dataType: deps.context.dataTypeResolver,
      },
    });
    const scalar = "scalar-table:int8";
    expect(
      host.pluginRegistry.register(
        {
          id: "scalar-table",
          name: "Scalar table",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Fixture byte table with plugin scalar types",
          requiredCapabilities: [],
          platform: { web: true, node: false },
          permissions: ["ui-contribution"],
          contributes: {
            protocols: [{ framing: "custom-frame", protocolId: "scalar-table", titleKey: "scalar.table" }],
            tableTypes: [{
              id: "memory",
              protocolId: "scalar-table",
              titleKey: "scalar.table",
              definitionMode: "value",
              addressLayout: {
                bits: 32,
                stride: 1,
                padShortHex: true,
                scalarTypes: [{ type: "int8", label: "CHAR" }],
              },
            }],
          },
        },
        {
          source: "installed",
          runtime: {
            activate(ctx) {
              ctx.registries.protocol.registerFrame(scalarTableCodec);
              ctx.registries.dataType.register("int8", {
                unitCount: 1,
                parse: (text) => ({ ok: true, value: { units: [Number(text)] } }),
                format: (units) => String(units[0]),
              });
            },
          },
        },
      ).ok,
    ).toBe(true);
    const controller = new AbortController();
    await startAppHost(deps, controller.signal);
    const latestResolver = () =>
      vi.mocked(deps.sinks.setDataTypeResolver).mock.lastCall?.[0];
    expect(latestResolver()?.isKnown(scalar)).toBe(true);
    expect(latestResolver()?.unitCount(scalar)).toBe(1);
    await host.pluginRegistry.setEnabled("scalar-table", false);
    expect(latestResolver()?.isKnown(scalar)).toBe(false);
    controller.abort();
  });

  it("按平台加载工厂并透传上下文 / 桥 / 取消信号", async () => {
    const { host } = makeFakeHost();
    const factory = vi.fn(() => asHost(host));
    const seenPlatforms: string[] = [];
    const deps = makeDeps({
      platform: "vscode",
      loadHostFactory: async (platform) => {
        seenPlatforms.push(platform);
        return factory;
      },
    });
    const controller = new AbortController();

    const started = await startAppHost(deps, controller.signal);

    expect(seenPlatforms).toEqual(["vscode"]);
    expect(factory).toHaveBeenCalledWith({
      context: deps.context,
      bridge: undefined,
      signal: controller.signal,
    });
    expect(started).toBe(asHost(host));
  });

  it("成功路径：主界面就绪后恢复插件并接入非关键服务", async () => {
    vi.useFakeTimers();
    try {
      const { host } = makeFakeHost();
      const deps = makeDeps({
        loadHostFactory: async () => () => asHost(host),
      });
      const controller = new AbortController();

      await startAppHost(deps, controller.signal);

      await vi.waitFor(() => {
        expect(host.startPlugins).toHaveBeenCalledTimes(1);
        expect(deps.sinks.setPluginsReady).toHaveBeenCalledWith(true);
        expect(host.subscribeCommLog).toHaveBeenCalledTimes(1);
        expect(host.subscribePollResult).toHaveBeenCalledTimes(1);
      });
      expect(deps.sinks.setDataTypeResolver).toHaveBeenCalledWith(
        deps.context.dataTypeResolver,
      );
      expect(deps.sinks.setHost).toHaveBeenCalledWith(asHost(host));
      expect(deps.sinks.setActiveHost).toHaveBeenCalledWith(asHost(host));
      expect(host.subscribeMessage).toHaveBeenCalledTimes(1);
      expect(host.subscribeSaveStatus).toHaveBeenCalledTimes(1);
      expect(host.subscribeConnectionState).toHaveBeenCalledTimes(1);

      await vi.waitFor(() => {
        expect(deps.sinks.setLoaded).toHaveBeenCalledTimes(1);
      });
      expect(deps.sinks.setWorkspace).toHaveBeenCalledTimes(1);
      expect(deps.sinks.setWorkspaceRecovery).toHaveBeenCalledWith(null);
      // 非 mock：首屏完成后再弹出 Connection Settings，避免表单依赖抢占首屏预算。
      await vi.advanceTimersByTimeAsync(3000);
      expect(deps.sinks.setConnectionModalOpen).toHaveBeenCalledWith(true);
      expect(host.connect).not.toHaveBeenCalled();
      // 就绪门：工作区加载落定后才切换外壳（未就绪时不得 ready，否则外壳会先渲染
      // 默认工作区，出现「侧栏/Tab/底部面板先默认后切换」的首屏闪烁）。
      await vi.waitFor(() => {
        expect(deps.sinks.setHostStatus).toHaveBeenLastCalledWith("ready");
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("插件恢复和非关键服务在 ready 之后的首屏任务中启动", async () => {
    const { host } = makeFakeHost();
    const deferred: { run: (() => void) | null } = { run: null };
    const deps = makeDeps({
      loadHostFactory: async () => () => asHost(host),
      scheduleAfterPaint: (task) => {
        deferred.run = task;
        return () => undefined;
      },
    });

    await startAppHost(deps, new AbortController().signal);

    await vi.waitFor(() => {
      expect(deps.sinks.setHostStatus).toHaveBeenLastCalledWith("ready");
    });
    expect(host.startPlugins).not.toHaveBeenCalled();
    expect(host.subscribeCommLog).not.toHaveBeenCalled();
    expect(host.subscribePollResult).not.toHaveBeenCalled();

    deferred.run?.();
    await vi.waitFor(() => {
      expect(host.startPlugins).toHaveBeenCalledTimes(1);
      expect(host.subscribeCommLog).toHaveBeenCalledTimes(1);
      expect(host.subscribePollResult).toHaveBeenCalledTimes(1);
      expect(deps.sinks.setPluginsReady).toHaveBeenCalledWith(true);
    });
  });

  it("外壳就绪门：ready 必在 setWorkspace 之后（外壳首帧即持久化状态）", async () => {
    const { host } = makeFakeHost();
    const order: string[] = [];
    const deps = makeDeps({
      loadHostFactory: async () => () => asHost(host),
    });
    deps.sinks.setWorkspace = vi.fn(() => {
      order.push("workspace");
    });
    deps.sinks.setHostStatus = vi.fn((status: HostStatus) => {
      order.push(`status:${status}`);
    });
    const controller = new AbortController();

    await startAppHost(deps, controller.signal);
    // 接线完成时不得已经 ready（工作区仍在加载）。
    expect(order).not.toContain("status:ready");

    await vi.waitFor(() => {
      expect(order).toContain("status:ready");
    });
    expect(order.indexOf("workspace")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("workspace")).toBeLessThan(
      order.indexOf("status:ready"),
    );
  });

  it("超时兜底：工作区加载挂起时按上限置 ready 并提示（不常驻骨架）", async () => {
    const { host } = makeFakeHost();
    // 永不落定的仓储读取（模拟挂起）。
    host.loadWorkspace = vi.fn(() => new Promise<never>(() => {}));
    const deps = makeDeps({
      loadHostFactory: async () => () => asHost(host),
      shellReadyTimeoutMs: 5,
    });
    const controller = new AbortController();

    await startAppHost(deps, controller.signal);

    await vi.waitFor(() => {
      expect(deps.sinks.setHostStatus).toHaveBeenLastCalledWith("ready");
    });
    expect(deps.sinks.appendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ messageKey: "messages.startupTimeout" }),
    );
  });

  it("工作区加载抛错也置 ready（应用以无 Host 外的空态保持可操作）", async () => {
    const { host } = makeFakeHost();
    host.loadWorkspace = vi.fn(async () => {
      throw new Error("repository failed");
    });
    const deps = makeDeps({
      loadHostFactory: async () => () => asHost(host),
    });
    const controller = new AbortController();

    await startAppHost(deps, controller.signal);

    await vi.waitFor(() => {
      expect(deps.sinks.setHostStatus).toHaveBeenLastCalledWith("ready");
    });
    expect(deps.sinks.setLoaded).toHaveBeenCalledTimes(1);
  });

  it("插件启动失败也置「插件就绪」（fail-open：以注册表为准，避免陈旧色种子长期生效）", async () => {
    const { host } = makeFakeHost();
    host.startPlugins = vi.fn(async () => {
      throw new Error("plugin store failed");
    });
    const deps = makeDeps({
      loadHostFactory: async () => () => asHost(host),
    });
    const controller = new AbortController();

    await startAppHost(deps, controller.signal);

    await vi.waitFor(() => {
      expect(deps.sinks.setPluginsReady).toHaveBeenCalledWith(true);
    });
    expect(deps.sinks.setHost).toHaveBeenCalledWith(asHost(host));
  });

  it("mock 模式：跳过连接弹窗，直接连接默认 RTU 配置", async () => {
    const { host } = makeFakeHost({ isMockMode: true });
    const deps = makeDeps({
      loadHostFactory: async () => () => asHost(host),
    });

    await startAppHost(deps, new AbortController().signal);

    await vi.waitFor(() => {
      expect(host.connect).toHaveBeenCalledTimes(1);
    });
    expect(host.connect).toHaveBeenCalledWith(
      expect.objectContaining({ protocol: "rtu" }),
      null,
    );
    expect(deps.sinks.setConnectionModalOpen).not.toHaveBeenCalled();
  });

  it("轮询结果接线：空工作区找不到绑定目标时不写状态或行", async () => {
    const { host, pollResultListeners } = makeFakeHost();
    const deps = makeDeps({
      loadHostFactory: async () => () => asHost(host),
    });

    await startAppHost(deps, new AbortController().signal);
    await vi.waitFor(() => {
      expect(pollResultListeners).toHaveLength(1);
    });
    const listener = pollResultListeners[0];
    listener?.({
      key: "row-1",
      sheetId: "sheet-1",
      address: 0,
      route: { unitAddress: 1, protocol: "rtu" },
      requestGeneration: 1,
      connectionGeneration: 1,
      result: { ok: true, value: 7 },
    });

    expect(deps.sinks.recordPollResult).not.toHaveBeenCalled();
    expect(deps.sinks.getWorkspaceSheets).toHaveBeenCalledTimes(1);
    // 空工作区无匹配行 → applyPollResult 返回 null → 不更新行。
    expect(deps.sinks.updateRow).not.toHaveBeenCalled();
  });

  it("applies batch and polling values while retaining Data after a timeout", async () => {
    const { host, pollResultListeners } = makeFakeHost();
    const sheet = makeSheetWithRow(1);
    const initialRow = sheet.rows[0];
    if (initialRow === undefined) throw new Error("Missing fixture row.");
    const sinks = makeSinks();
    vi.mocked(sinks.getWorkspaceSheets).mockReturnValue([sheet]);
    vi.mocked(sinks.updateRow).mockImplementation((rowId, update) => {
      sheet.rows = sheet.rows.map((row) =>
        row.rowId === rowId ? update(row) : row,
      );
    });
    const controller = new AbortController();
    try {
      await startAppHost(
        makeDeps({ sinks, loadHostFactory: async () => () => asHost(host) }),
        controller.signal,
      );
      await vi.waitFor(() => expect(pollResultListeners).toHaveLength(1));
      const listener = pollResultListeners[0];
      if (listener === undefined) throw new Error("Missing poll subscription.");
      const identity = {
        key: initialRow.rowId,
        sheetId: sheet.sheetId,
        address: 1,
        route: { unitAddress: 1, protocol: "rtu" },
        requestGeneration: 1,
        connectionGeneration: 1,
      };
      for (const [value, text] of [
        [0x0102, "0102"],
        [7, "0007"],
        [255, "00FF"],
      ] as const) {
        listener({ ...identity, result: { ok: true, value } });
        expect(sheet.rows[0]?.cellText).toBe(text);
        expect(sheet.rows[0]?.registerValues?.[0]?.value).toBe(value);
      }
      const before = sheet.rows[0];
      listener({
        ...identity,
        result: {
          ok: false,
          error: createMamepError({
            code: "REQUEST_TIMEOUT",
            category: "timeout",
            userMessageKey: "errors.requestTimeout",
            technicalMessage: "Test timeout.",
          }),
        },
      });
      expect(sheet.rows[0]).toBe(before);
      expect(sinks.recordPollResult).toHaveBeenLastCalledWith(
        initialRow.rowId,
        expect.objectContaining({ ok: false }),
      );
      expect(sinks.updateRow).toHaveBeenCalledTimes(3);
    } finally {
      controller.abort();
    }
  });

  it("旧 Unit ID 的迟到失败结果不写当前行状态", async () => {
    const { host, pollResultListeners } = makeFakeHost();
    const sinks = makeSinks();
    const sheet = makeSheetWithRow(2);
    const row = sheet.rows[0];
    if (row === undefined) throw new Error("expected row");
    vi.mocked(sinks.getWorkspaceSheets).mockReturnValue([sheet]);
    const deps = makeDeps({
      sinks,
      loadHostFactory: async () => () => asHost(host),
    });

    await startAppHost(deps, new AbortController().signal);
    await vi.waitFor(() => {
      expect(pollResultListeners).toHaveLength(1);
    });
    const listener = pollResultListeners[0];
    listener?.({
      key: row.rowId,
      sheetId: sheet.sheetId,
      address: 1,
      route: { unitAddress: 1, protocol: "rtu" },
      requestGeneration: 3,
      connectionGeneration: 1,
      result: {
        ok: false,
        error: createMamepError({
          code: "REQUEST_TIMEOUT",
          category: "timeout",
          userMessageKey: "errors.requestTimeout",
          technicalMessage: "late timeout",
        }),
      },
    });

    expect(sinks.recordPollResult).not.toHaveBeenCalled();
    expect(sinks.updateRow).not.toHaveBeenCalled();
  });

  it("rejects non-finite float poll results without replacing Data", async () => {
    const { host, pollResultListeners } = makeFakeHost();
    const sinks = makeSinks();
    const sheet = makeSheetWithRow(1);
    const row = sheet.rows[0];
    if (row === undefined) throw new Error("expected row");
    row.dataType = "float32";
    row.registerCount = 2;
    row.cellText = "1";
    vi.mocked(sinks.getWorkspaceSheets).mockReturnValue([sheet]);
    const deps = makeDeps({ sinks, loadHostFactory: async () => () => asHost(host) });
    await startAppHost(deps, new AbortController().signal);
    await vi.waitFor(() => expect(pollResultListeners).toHaveLength(1));
    pollResultListeners[0]?.({
      key: row.rowId, sheetId: sheet.sheetId, address: 1,
      route: { unitAddress: 1, protocol: "rtu" }, requestGeneration: 1, connectionGeneration: 1,
      result: { ok: true, value: [0x7f80, 0] },
    });
    expect(sinks.recordPollResult).toHaveBeenCalledWith(row.rowId, expect.objectContaining({
      ok: false, error: expect.objectContaining({ code: "DATA_NON_FINITE" }),
    }));
    expect(sinks.updateRow).not.toHaveBeenCalled();
    expect(row.cellText).toBe("1");
  });
  it("rejects incomplete timestamp poll results without replacing Data", async () => {
    const { host, pollResultListeners } = makeFakeHost();
    const sinks = makeSinks();
    const sheet = makeSheetWithRow(1);
    const row = sheet.rows[0];
    if (row === undefined) throw new Error("expected row");
    row.dataType = "unix-timestamp";
    row.registerCount = 4;
    row.cellText = "1";
    vi.mocked(sinks.getWorkspaceSheets).mockReturnValue([sheet]);
    const deps = makeDeps({ sinks, loadHostFactory: async () => () => asHost(host) });
    await startAppHost(deps, new AbortController().signal);
    await vi.waitFor(() => expect(pollResultListeners).toHaveLength(1));
    pollResultListeners[0]?.({
      key: row.rowId, sheetId: sheet.sheetId, address: 1,
      route: { unitAddress: 1, protocol: "rtu" }, requestGeneration: 1, connectionGeneration: 1,
      result: { ok: true, value: [0, 0] },
    });
    expect(sinks.recordPollResult).toHaveBeenCalledWith(row.rowId, expect.objectContaining({
      ok: false, error: expect.objectContaining({ code: "DATA_INVALID_REGISTER_COUNT" }),
    }));
    expect(sinks.updateRow).not.toHaveBeenCalled();
    expect(row.cellText).toBe("1");
  });

  it("工厂加载失败：提示 hostLoadFailed + 失败态，且不接线不抛", async () => {
    const deps = makeDeps({
      loadHostFactory: async () => {
        throw new Error("chunk load failed");
      },
    });

    const started = await startAppHost(deps, new AbortController().signal);

    expect(started).toBeNull();
    expect(deps.sinks.setHostStatus).toHaveBeenLastCalledWith("failed");
    expect(deps.sinks.appendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "error",
        messageKey: "messages.hostLoadFailed",
        detail: "chunk load failed",
      }),
    );
    expect(deps.sinks.setHost).not.toHaveBeenCalled();
  });

  it("宿主构造抛错：走同一失败兜底（不接线、不抛）", async () => {
    const deps = makeDeps({
      loadHostFactory: async () => () => {
        throw new Error("constructor boom");
      },
    });

    await expect(
      startAppHost(deps, new AbortController().signal),
    ).resolves.toBeNull();
    expect(deps.sinks.setHostStatus).toHaveBeenLastCalledWith("failed");
    expect(deps.sinks.setHost).not.toHaveBeenCalled();
  });

  it("pending 期间取消：不接线、不写任何状态、无 host 可释放", async () => {
    let resolveLoad: ((factory: PlatformHostFactory) => void) | undefined;
    const { host } = makeFakeHost();
    const deps = makeDeps({
      loadHostFactory: () =>
        new Promise<PlatformHostFactory>((resolve) => {
          resolveLoad = resolve;
        }),
    });
    const controller = new AbortController();

    const pending = startAppHost(deps, controller.signal);
    controller.abort();
    resolveLoad?.(() => asHost(host));

    await expect(pending).resolves.toBeNull();
    expect(deps.sinks.setHost).not.toHaveBeenCalled();
    expect(deps.sinks.setHostStatus).not.toHaveBeenCalled();
    expect(host.startPlugins).not.toHaveBeenCalled();
    expect(host.dispose).not.toHaveBeenCalled();
  });

  it("工厂已构造后取消：立即释放且不接线", async () => {
    const { host } = makeFakeHost();
    const controller = new AbortController();
    const deps = makeDeps({
      loadHostFactory: async () => () => {
        controller.abort();
        return asHost(host);
      },
    });

    await expect(startAppHost(deps, controller.signal)).resolves.toBeNull();

    expect(host.dispose).toHaveBeenCalledTimes(1);
    expect(deps.sinks.setHost).not.toHaveBeenCalled();
    expect(host.startPlugins).not.toHaveBeenCalled();
  });

  it("异步工厂（Android：构造前 await 能力探测）：await 完成后正常接线", async () => {
    const { host } = makeFakeHost();
    const deps = makeDeps({
      loadHostFactory: async () => async () => {
        await Promise.resolve();
        return asHost(host);
      },
    });

    await expect(
      startAppHost(deps, new AbortController().signal),
    ).resolves.toBe(asHost(host));
    expect(deps.sinks.setHost).toHaveBeenCalledWith(asHost(host));
    await vi.waitFor(() => {
      expect(host.startPlugins).toHaveBeenCalledTimes(1);
    });
  });

  it("异步工厂在 await 期间被取消：仍释放且不接线", async () => {
    const { host } = makeFakeHost();
    const controller = new AbortController();
    const deps = makeDeps({
      loadHostFactory: async () => async () => {
        // 模拟探测耗时：await 后宿主才构造出来，此时取消已发生。
        await Promise.resolve();
        controller.abort();
        return asHost(host);
      },
    });

    await expect(startAppHost(deps, controller.signal)).resolves.toBeNull();

    expect(host.dispose).toHaveBeenCalledTimes(1);
    expect(deps.sinks.setHost).not.toHaveBeenCalled();
    expect(host.startPlugins).not.toHaveBeenCalled();
  });

  it("visibilitychange：隐藏时挂起后台并 flush；abort 时退订并释放 host", async () => {
    const { host } = makeFakeHost();
    const listeners = new Set<() => void>();
    const doc: VisibilityDocument = {
      visibilityState: "visible",
      addEventListener: (_type, listener) => {
        listeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        listeners.delete(listener);
      },
    };
    const controller = new AbortController();
    const deps = makeDeps({
      documentRef: doc,
      loadHostFactory: async () => () => asHost(host),
    });

    await startAppHost(deps, controller.signal);
    await vi.waitFor(() => {
      expect(listeners.size).toBe(1);
    });

    Object.defineProperty(doc, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    for (const listener of listeners) listener();

    expect(host.setBackgroundSuspended).toHaveBeenCalledWith(true);
    expect(host.flush).toHaveBeenCalledTimes(1);

    controller.abort();
    expect(listeners.size).toBe(0);
    expect(host.dispose).toHaveBeenCalledTimes(1);
  });

  it("backgroundLifecycle=false：页面隐藏只 flush，不调用本地会话生命周期桥", async () => {
    const { host } = makeFakeHost({ backgroundLifecycle: false });
    const listeners = new Set<() => void>();
    const doc: VisibilityDocument = {
      visibilityState: "visible",
      addEventListener: (_type, listener) => {
        listeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        listeners.delete(listener);
      },
    };
    const deps = makeDeps({
      loadHostFactory: vi.fn(async () => () => asHost(host)),
      documentRef: doc,
    });
    const controller = new AbortController();

    await startAppHost(deps, controller.signal);
    await vi.waitFor(() => {
      expect(listeners.size).toBe(1);
    });
    Object.defineProperty(doc, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    for (const listener of listeners) listener();

    expect(host.setBackgroundSuspended).not.toHaveBeenCalled();
    expect(host.flush).toHaveBeenCalledTimes(1);
    controller.abort();
  });
});
