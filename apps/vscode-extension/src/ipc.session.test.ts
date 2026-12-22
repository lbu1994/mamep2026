import { describe, expect, it, vi } from "vitest";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import type { ConnectionState } from "@mamep2026/communication";
import { handleVscodeInvoke, okResponse } from "./ipc";
import { parseHostMessage } from "@mamep2026/platform-api";
import { request, makeSession, makeDeps } from "./ipc.test-utils";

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
      enumerateSerialPorts: vi.fn(async () => ok([{ portId: "COM4", label: "Fake (COM4)" }])),
    });
    const result = await handleVscodeInvoke(request("serial-enumerate"), makeDeps({ session }));
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual([{ portId: "COM4", label: "Fake (COM4)" }]);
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

  it("accepts row revocation without cancelling an unrelated batch", async () => {
    const session = makeSession();
    const result = await handleVscodeInvoke(
      request("session-revoke-rows", { rowIds: ["row-123"] }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.cancelBatch).not.toHaveBeenCalled();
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
    const result = await handleVscodeInvoke(request("session-get-state"), makeDeps({ session }));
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
    expect(session.traceStart).toHaveBeenCalledWith("row-1", 100, 200, 2, route, identity);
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
