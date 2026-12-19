import { describe, expect, it, vi } from "vitest";
import {
  createDefaultRtuProfile,
  createDefaultTcpProfile,
  createEmptyRow,
  RegisterAddress,
} from "@mamep2026/domain";
import type { ConnectionState } from "@mamep2026/communication";
import { createFakeBridge, makeHost } from "./vscode-app-host.test-utils";

describe("VscodeAppHost RTU 远程会话代理（2026-08-23）", () => {
  it("connect 经 session-connect RPC 委托 Extension Host（携带 profile payload 与从站地址）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const profile = createDefaultRtuProfile();
    const result = await host.connect(profile, {
      id: "COM4",
      label: "Fake (COM4)",
    });
    expect(result.ok).toBe(true);
    expect(bridge.sessionConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        portId: "COM4",
        slaveAddress: 1,
        profile: expect.objectContaining({ protocol: "rtu", baudRate: 9600 }),
      }),
    );
    expect(host.getConnectionState()).toBe("connected");
  });

  it("connect 带 options.protocol 时透传到 session-connect（非 rtu 分支）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const profile = createDefaultRtuProfile();
    const result = await host.connect(
      profile,
      { id: "COM4", label: "Fake (COM4)" },
      {
        protocol: "modbus-basic-tables:coil",
      },
    );
    expect(result.ok).toBe(true);
    expect(bridge.sessionConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        portId: "COM4",
        protocol: "modbus-basic-tables:coil",
        profile: expect.objectContaining({ protocol: "rtu", baudRate: 9600 }),
      }),
    );
  });

  it("connect 不带 protocol 或 protocol 为 rtu 时不携带 protocol 字段", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const profile = createDefaultRtuProfile();
    await host.connect(profile, { id: "COM4", label: "Fake (COM4)" }, { protocol: "rtu" });
    const call = (bridge.sessionConnect as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(call).toBeDefined();
    expect(call).not.toHaveProperty("protocol");
  });

  it("session-connect 失败时连接不虚报成功", async () => {
    const { bridge } = createFakeBridge();
    (bridge.sessionConnect as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      error: {
        code: "SERIAL_PORT_IN_USE",
        category: "transport",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.serialPortInUse",
        technicalMessage: "in use",
      },
    });
    const host = makeHost(bridge);
    const result = await host.connect(createDefaultRtuProfile(), {
      id: "COM4",
      label: "x",
    });
    expect(result.ok).toBe(false);
    expect(host.getConnectionState()).toBe("disconnected");
  });

  it("enumerateSerialPorts 走 serial-enumerate RPC 并缓存端口列表", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const result = await host.enumerateSerialPorts();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual([{ portId: "COM4", label: "Fake (COM4)" }]);
    const handle = await host.selectSerialPort("COM4");
    expect(handle.ok).toBe(true);
    if (handle.ok) expect(handle.value).toEqual({ id: "COM4", label: "Fake (COM4)" });
  });

  it("readRow / writeRow 经 RPC 委托（row 序列化为 payload）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const profile = createDefaultRtuProfile();
    await host.connect(profile, { id: "COM4", label: "x" });
    const row = createEmptyRow();
    const address = RegisterAddress.create(0x1000);
    if (address.ok) row.addressValue = address.value;
    const read = await host.readRow(row);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.value).toBe(0x1234);
    expect(bridge.sessionReadRow).toHaveBeenCalledWith(
      expect.objectContaining({
        rowId: row.rowId,
        addressValue: { value: 0x1000 },
      }),
      { unitAddress: 1, protocol: "rtu" },
    );
    const write = await host.writeRow(row);
    expect(write.ok).toBe(true);
    if (write.ok) expect(write.value).toEqual({ kind: "write-succeeded-no-verify" });
  });

  it("writeRow 携带 writeVerify 经 sessionWriteRow 转发（2026-08-26）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const row = createEmptyRow();
    const address = RegisterAddress.create(0x1000);
    if (address.ok) row.addressValue = address.value;
    row.cellText = "1234";
    const write = await host.writeRow(row, {
      writeVerify: { mode: "delayed", delayMs: 100 },
    });
    expect(write.ok).toBe(true);
    expect(bridge.sessionWriteRow).toHaveBeenCalledWith(
      expect.objectContaining({
        rowId: row.rowId,
        addressValue: { value: 0x1000 },
      }),
      { mode: "delayed", delayMs: 100 },
      { unitAddress: 1, protocol: "rtu" },
    );
  });

  it("connection-state 事件更新缓存并通知订阅者", () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeHost(bridge);
    const states: ConnectionState[] = [];
    host.subscribeConnectionState((s) => states.push(s));
    emit({ kind: "connection-state", payload: { state: "connected" } });
    expect(host.getConnectionState()).toBe("connected");
    expect(states).toEqual(["connected"]);
  });

  it("poll-result 事件经 fromResultPayload 还原并通知订阅者", () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeHost(bridge);
    const results: Array<[string, number, number]> = [];
    host.subscribePollResult((event) => {
      if (event.result.ok)
        results.push([
          event.key,
          event.address,
          Array.isArray(event.result.value) ? (event.result.value[0] ?? 0) : event.result.value,
        ]);
    });
    emit({
      kind: "poll-result",
      payload: {
        key: "row-a",
        sheetId: "sheet-a",
        address: 1,
        route: { unitAddress: 1, protocol: "rtu" },
        requestGeneration: 1,
        connectionGeneration: 1,
        result: { ok: true, value: 0xabcd },
      },
    });
    expect(results).toEqual([["row-a", 1, 0xabcd]]);
  });

  it("comm-log 事件还原 CommunicationLogEvent（bytes 从 hex 还原）", () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeHost(bridge);
    const bytes: number[][] = [];
    host.subscribeCommLog((e) => bytes.push(Array.from(e.bytes)));
    emit({
      kind: "comm-log",
      payload: {
        event: {
          timestamp: 1,
          direction: "request",
          bytesHex: "010300000001",
          protocol: "rtu",
          slaveAddress: 1,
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
    expect(bytes).toEqual([[1, 3, 0, 0, 0, 1]]);
  });

  it("app-message 事件（设备拔出）通知订阅者", () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeHost(bridge);
    const keys: string[] = [];
    host.subscribeMessage((m) => keys.push(m.messageKey));
    emit({
      kind: "app-message",
      payload: {
        message: {
          timestamp: 1,
          level: "error",
          messageKey: "messages.deviceDisconnected",
          detail: null,
        },
      },
    });
    expect(keys).toEqual(["messages.deviceDisconnected"]);
  });

  it("readAllRows 单次往返：携带渲染端 batchId，cancel 经 session-batch-cancel 转发", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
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

  it("traceStart/traceStop 与 polling 命令经 RPC 委托", () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    host.traceStart("row-a", 1, 100);
    expect(bridge.sessionTraceStart).toHaveBeenCalledWith(
      "row-a",
      1,
      100,
      1,
      {
        unitAddress: 1,
        protocol: "rtu",
      },
      undefined,
    );
    host.traceStop("row-a");
    expect(bridge.sessionTraceStop).toHaveBeenCalledWith("row-a");
    host.updatePollingTargets([{ key: "row-a", sheetId: "sheet-a", address: 1 }]);
    expect(bridge.sessionUpdatePollingTargets).toHaveBeenCalledWith([
      {
        key: "row-a",
        sheetId: "sheet-a",
        address: 1,
        route: { unitAddress: 1, protocol: "rtu" },
      },
    ]);
    host.startPolling();
    expect(bridge.sessionPollingStart).toHaveBeenCalled();
    host.stopPolling();
    expect(bridge.sessionPollingStop).toHaveBeenCalled();
  });
});

describe("VscodeAppHost TCP 远程会话代理（2026-08-23）", () => {
  it("connectTcp 经 session-tcp-connect RPC 委托 Extension Host（携带 TCP profile payload）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    const profile = createDefaultTcpProfile("PLC-502");
    profile.host = "192.168.1.10";
    profile.port = 502;
    profile.unitId = 1;
    const result = await host.connectTcp(profile);
    expect(result.ok).toBe(true);
    expect(bridge.sessionTcpConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: expect.objectContaining({
          protocol: "tcp",
          host: "192.168.1.10",
          port: 502,
          unitId: 1,
        }),
      }),
    );
    expect(host.getConnectionState()).toBe("connected");
    // 通信属性摘要显示 host:port。
    expect(host.getCommProperties().portLabel).toBe("192.168.1.10:502");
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
    const host = makeHost(bridge);
    const result = await host.connectTcp(createDefaultTcpProfile());
    expect(result.ok).toBe(false);
    expect(host.getConnectionState()).toBe("disconnected");
  });

  it("TCP 活动时 setSlaveAddress 经 session-set-unit-id 转发（2026-08-25）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    await host.connectTcp(createDefaultTcpProfile());

    host.setSlaveAddress(9);
    // TCP 路径：Unit ID 会话内动态修改经新 kind 到 Extension Host（不再守卫为 no-op）。
    expect(bridge.sessionSetUnitId).toHaveBeenCalledWith(9);
    expect(bridge.sessionSetSlaveAddress).not.toHaveBeenCalled();
  });

  it("RTU 活动时 setSlaveAddress 仍走 session-set-slave-address（每表从站地址不回归）", async () => {
    const { bridge } = createFakeBridge();
    const host = makeHost(bridge);
    // 未连接（无 TCP profile）：走 RTU 从站地址路径。
    host.setSlaveAddress(7);
    expect(bridge.sessionSetSlaveAddress).toHaveBeenCalledWith(7);
    expect(bridge.sessionSetUnitId).not.toHaveBeenCalled();
  });
});
