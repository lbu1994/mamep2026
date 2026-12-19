import type { HostPluginSnapshot } from "@mamep2026/plugin-api/host";
import { describe, expect, it, vi } from "vitest";
import type { Result } from "@mamep2026/domain";
import type { MamepHostApi } from "@mamep2026/platform-api";
import { createDefaultTcpProfile, type TcpConnectionProfile } from "@mamep2026/domain";
import { InMemoryWorkspaceRepository, ScriptedModbusRtuDevice } from "@mamep2026/test-kit";
import { ElectronAppHost } from "./electron-app-host";
import { createFakeBridge, createFakeWebSerial, makeRow } from "./electron-app-host.test-utils";

describe("ElectronAppHost TCP 远程会话代理（2026-08-23 两端 TCP 接线）", () => {
  function makeTcpHost(bridge: MamepHostApi): ElectronAppHost {
    const device = new ScriptedModbusRtuDevice();
    const { serial } = createFakeWebSerial(device);
    return new ElectronAppHost(bridge, {
      serial,
      repository: new InMemoryWorkspaceRepository(),
    });
  }

  it("connectTcp 经 session-tcp-connect 委托主进程并进入 connected（TCP 路由生效）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeTcpHost(bridge);
    const profile: TcpConnectionProfile = createDefaultTcpProfile("PLC-502");
    profile.host = "192.168.1.10";
    profile.port = 502;
    const result = await host.connectTcp(profile);
    expect(result.ok).toBe(true);
    expect(bridge.sessionTcpConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: expect.objectContaining({
          protocol: "tcp",
          host: "192.168.1.10",
          port: 502,
        }),
      }),
    );
    expect(host.getConnectionState()).toBe("connected");
    expect(host.getCommProperties().portLabel).toBe("192.168.1.10:502");
  });

  it("TCP 路由：readRow/writeRow/轮询/Trace 经主进程会话 RPC，不落 inner", async () => {
    const { bridge } = createFakeBridge();
    const host = makeTcpHost(bridge);
    await host.connectTcp(createDefaultTcpProfile());

    const read = await host.readRow(makeRow(0x0001));
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.value).toBe(0xabcd);
    expect(bridge.sessionReadRow).toHaveBeenCalled();

    const write = await host.writeRow(makeRow(0x0002));
    expect(write.ok).toBe(true);
    expect(bridge.sessionWriteRow).toHaveBeenCalled();

    host.updatePollingTargets([{ key: "row-a", sheetId: "sheet-a", address: 1 }]);
    host.startPolling();
    host.traceStart("row-a", 1, 100);
    host.traceStop("row-a");
    expect(bridge.sessionUpdatePollingTargets).toHaveBeenCalled();
    expect(bridge.sessionPollingStart).toHaveBeenCalled();
    expect(bridge.sessionTraceStart).toHaveBeenCalledWith(
      "row-a",
      1,
      100,
      1,
      {
        unitAddress: 0,
        protocol: "tcp",
        addressTransform: null,
      },
      undefined,
    );
  });

  it("passes trace identity through the TCP bridge", async () => {
    const { bridge } = createFakeBridge();
    const host = makeTcpHost(bridge);
    await host.connectTcp(createDefaultTcpProfile());
    const identity = { sheetId: "sheet-1", rowId: "row-1", generation: 42 };
    const route = { unitAddress: 7, protocol: "tcp" };
    host.traceStart("row-1", 100, 200, 2, route, identity);
    expect(bridge.sessionTraceStart).toHaveBeenCalledWith("row-1", 100, 200, 2, route, identity);
  });

  it("TCP writeRow 携带 writeVerify 经 sessionWriteRow 转发（2026-08-26）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeTcpHost(bridge);
    await host.connectTcp(createDefaultTcpProfile());

    const row = makeRow(0x0002);
    row.cellText = "1234";
    const write = await host.writeRow(row, {
      writeVerify: { mode: "immediate", delayMs: null },
    });
    expect(write.ok).toBe(true);
    expect(bridge.sessionWriteRow).toHaveBeenCalledWith(
      expect.objectContaining({
        rowId: row.rowId,
        addressValue: { value: 0x0002 },
      }),
      { mode: "immediate", delayMs: null },
      { unitAddress: 0, protocol: "tcp", addressTransform: null },
    );
  });

  it("TCP 活动时 setSlaveAddress 经 session-set-unit-id 转发主进程（2026-08-25）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeTcpHost(bridge);
    await host.connectTcp(createDefaultTcpProfile());

    host.setSlaveAddress(9);
    // TCP 路径：Unit ID 动态修改经远程 RPC 到主进程（不再守卫为 no-op）。
    expect(bridge.sessionSetUnitId).toHaveBeenCalledWith(9);
  });

  it("TCP readAllRows：携带渲染端 batchId，cancel 经 session-batch-cancel 转发", async () => {
    const { bridge } = createFakeBridge();
    const host = makeTcpHost(bridge);
    await host.connectTcp(createDefaultTcpProfile());

    const handle = host.readAllRows([{ key: "row-a", sheetId: "sheet-a", address: 1 }]);
    const summary = await handle.promise;
    expect(summary.ok).toBe(true);
    if (summary.ok) expect(summary.value.successCount).toBe(1);

    // 渲染端生成唯一 batchId 并随 session-batch-read 请求传入。
    const call = (bridge.sessionBatchRead as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call?.[0]).toMatch(/^batch-/);
    expect(call?.[1]).toEqual([{ key: "row-a", sheetId: "sheet-a", address: 1 }]);

    // cancel 经 session-batch-cancel RPC 转发同一 batchId（幂等、异常安全）。
    const batchId = call?.[0];
    handle.cancel();
    expect(bridge.sessionBatchCancel).toHaveBeenCalledWith(batchId);
  });

  it("主进程 session 事件（comm-log/connection-state）转发本地订阅者", () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeTcpHost(bridge);
    const states: string[] = [];
    host.subscribeConnectionState((s) => states.push(s));
    emit({ kind: "connection-state", payload: { state: "interrupted" } });
    expect(states).toEqual(["interrupted"]);
    const logs: number[][] = [];
    host.subscribeCommLog((e) => logs.push(Array.from(e.bytes)));
    emit({
      kind: "comm-log",
      payload: {
        event: {
          timestamp: 1,
          direction: "request",
          bytesHex: "000100000006",
          protocol: "tcp",
          slaveAddress: 0,
          functionCode: 3,
          userAddress: 0,
          sentAddress: 0,
          quantity: 1,
          attempt: 1,
          status: "success",
          errorCode: null,
          exceptionCode: null,
          source: "manual-read",
          durationMs: null,
        },
      },
    });
    expect(logs).toEqual([[0, 1, 0, 0, 0, 6]]);
  });

  it("dispose 退订主进程桥事件：StrictMode 双挂载下旧 host 不再重复投递（2026-08-23）", async () => {
    const { bridge, emit } = createFakeBridge();
    const logs: number[][] = [];
    const host1 = makeTcpHost(bridge);
    host1.subscribeCommLog((e) => logs.push(Array.from(e.bytes)));
    await host1.dispose();
    const host2 = makeTcpHost(bridge);
    host2.subscribeCommLog((e) => logs.push(Array.from(e.bytes)));
    emit({
      kind: "comm-log",
      payload: {
        event: {
          timestamp: 1,
          direction: "request",
          bytesHex: "000100000006",
          protocol: "tcp",
          slaveAddress: 0,
          functionCode: 3,
          userAddress: 0,
          sentAddress: 0,
          quantity: 1,
          attempt: 1,
          status: "success",
          errorCode: null,
          exceptionCode: null,
          source: "manual-read",
          durationMs: null,
        },
      },
    });
    // 只允许当前 host 投递：仅 host2 → 1 条。
    expect(logs).toEqual([[0, 1, 0, 0, 0, 6]]);
  });

  it("session-tcp-connect 失败时连接不虚报成功", async () => {
    const { bridge } = createFakeBridge();
    (bridge.sessionTcpConnect as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      error: {
        code: "TCP_CONNECTION_FAILED",
        category: "connection",
        severity: "error",
        retryable: true,
        userMessageKey: "errors.tcpConnectionFailed",
        technicalMessage: "refused",
      },
    });
    const host = makeTcpHost(bridge);
    const result = await host.connectTcp(createDefaultTcpProfile());
    expect(result.ok).toBe(false);
    expect(host.getConnectionState()).toBe("disconnected");
  });
});

describe("host plugin state bridge", () => {
  it("keeps a newer event when the startup query arrives late and applies retry results", async () => {
    const { bridge, emit } = createFakeBridge();
    const active: HostPluginSnapshot = {
      schemaVersion: 0,
      revision: 1,
      error: null,
      plugins: [
        {
          pluginId: "bridge-vendor",
          contentDigest: null,
          generation: 1,
          stage: "active",
          contributions: {
            protocolIds: ["bridge-vendor:vendor-protocol"],
            dataTypeIds: [],
            addressTransformIds: [],
          },
          errors: [],
        },
      ],
    };
    let respond: (result: Result<HostPluginSnapshot>) => void = () => {};
    bridge.hostPluginState = vi.fn(
      () =>
        new Promise<Result<HostPluginSnapshot>>((resolve) => {
          respond = resolve;
        }),
    );
    bridge.reloadHostPlugin = vi.fn(async () => ({
      ok: true as const,
      value: { ...active, revision: 3 },
    }));
    const { serial } = createFakeWebSerial(new ScriptedModbusRtuDevice());
    const host = new ElectronAppHost(bridge, {
      serial,
      repository: new InMemoryWorkspaceRepository(),
    });
    const starting = host.startPlugins();
    await vi.waitFor(() => expect(bridge.hostPluginState).toHaveBeenCalledOnce());
    host.pluginRegistry.register(
      {
        id: "bridge-vendor",
        name: "Bridge vendor",
        version: "1.0.0",
        apiVersion: "0.0",
        description: "Bridge regression",
        platform: { web: true, node: true },
        permissions: [],
        contributes: {
          protocols: [
            { framing: "custom-frame", protocolId: "vendor-protocol", titleKey: "Vendor" },
          ],
        },
      },
      { source: "installed" },
    );
    emit({
      kind: "plugin-host-state",
      payload: {
        ...active,
        revision: 2,
        plugins: active.plugins.map((plugin) => ({
          ...plugin,
          stage: "failed",
        })),
      },
    });
    respond({ ok: true, value: active });
    await starting;
    await vi.waitFor(() =>
      expect(host.pluginRegistry.getHostState("bridge-vendor")?.stage).toBe("failed"),
    );
    expect(host.capabilities.protocolExtensions).not.toContain("bridge-vendor:vendor-protocol");
    expect((await host.reloadHostPlugin("bridge-vendor")).ok).toBe(true);
    expect(host.pluginRegistry.getHostState("bridge-vendor")?.stage).toBe("active");
    expect(bridge.reloadHostPlugin).toHaveBeenCalledWith("bridge-vendor");
    expect(host.capabilities.protocolExtensions).not.toContain("bridge-vendor:vendor-protocol");
    await host.dispose();
  });
});

it("cleans unsupported plugin records and refreshes host state", async () => {
  const { bridge } = createFakeBridge();
  const snapshot: HostPluginSnapshot = {
    schemaVersion: 0,
    revision: 2,
    error: null,
    plugins: [],
  };
  bridge.pluginStoreCleanup = vi.fn(async () => ({
    ok: true as const,
    value: { removed: 1 },
  }));
  bridge.hostPluginState = vi.fn(async () => ({
    ok: true as const,
    value: snapshot,
  }));
  const host = new ElectronAppHost(bridge, {
    repository: new InMemoryWorkspaceRepository(),
  });
  expect(await host.cleanupUnsupportedPlugins()).toEqual({
    ok: true,
    value: { removed: 1 },
  });
  expect(bridge.pluginStoreCleanup).toHaveBeenCalledTimes(1);
  expect(bridge.hostPluginState).toHaveBeenCalledTimes(1);
  await host.dispose();
});
