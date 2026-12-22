import { describe, expect, it, vi } from "vitest";
import type { ConnectionState } from "@mamep2026/communication";
import {
  createEmptyWorkspace,
  createMamepError,
  fail,
  ok,
  workspaceSchemaVersion,
} from "@mamep2026/domain";
import type { TcpConnectionProfile } from "@mamep2026/domain";
import { serializeWorkspace } from "@mamep2026/workspace";
import { handleRequest } from "./ipc";
import { request, makeSession, makeWorkspaceRepo, makeDeps } from "./ipc.test-utils";

describe("主进程 TCP 会话 kind（2026-08-23 两端 TCP 接线）", () => {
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

  it("session-tcp-connect 重建 TCP profile 并调用主进程会话 connectTcp", async () => {
    const session = makeSession();
    const result = await handleRequest(
      request("session-tcp-connect", { profile: tcpProfile }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.connectTcp).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: "tcp",
        host: "192.168.1.10",
        port: 502,
      }) as TcpConnectionProfile,
    );
  });

  it("session-read-row 经主进程会话 readRow 返回数值", async () => {
    const session = makeSession();
    const result = await handleRequest(
      request("session-read-row", {
        row: {
          rowId: "row-1",
          order: 1,
          name: "",
          comment: "",
          addressDraft: "",
          addressValue: { value: 1 },
          dataType: "hex",
          pollingEnabled: false,
          cellText: "",
          registerValues: null,
          createdAt: 0,
          updatedAt: 0,
        },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    if (result.type === "response") expect(result.payload).toBe(0x1234);
  });

  it("session-write-row 携带 writeVerify 调用会话 writeRow 并投影 WriteOutcome（2026-08-26）", async () => {
    const session = makeSession({
      writeRow: vi.fn(async () =>
        ok({
          kind: "write-succeeded-verify-matched" as const,
          readValues: [0x04d2],
        }),
      ),
    });
    const result = await handleRequest(
      request("session-write-row", {
        row: {
          rowId: "row-1",
          order: 1,
          name: "",
          comment: "",
          addressDraft: "",
          addressValue: { value: 0x1000 },
          dataType: "hex",
          pollingEnabled: false,
          cellText: "04D2",
          registerValues: null,
          createdAt: 0,
          updatedAt: 0,
        },
        writeVerify: { mode: "immediate", delayMs: null },
        route: { unitAddress: 1, protocol: "tcp" },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.writeRow).toHaveBeenCalledWith(
      expect.objectContaining({ rowId: "row-1", cellText: "04D2" }),
      { writeVerify: { mode: "immediate", delayMs: null } },
      { unitAddress: 1, protocol: "tcp" },
    );
    if (result.type === "response") {
      expect(result.payload).toEqual({
        kind: "write-succeeded-verify-matched",
        readValues: [0x04d2],
      });
    }
  });

  it("session-get-state 返回主进程会话连接状态", async () => {
    const session = makeSession({
      getConnectionState: vi.fn(() => "connected" as ConnectionState),
    });
    const result = await handleRequest(request("session-get-state"), makeDeps({ session }));
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({ connectionState: "connected" });
    }
  });

  it("session-set-unit-id 调用主进程会话 setUnitId（TCP Unit ID 会话内动态修改，2026-08-25）", async () => {
    const session = makeSession();
    const result = await handleRequest(
      request("session-set-unit-id", { unitId: 9 }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.setUnitId).toHaveBeenCalledWith(9);
  });

  it("session-batch-read 携带 batchId 调用 readAllRows 并返回汇总", async () => {
    const session = makeSession();
    const result = await handleRequest(
      request("session-batch-read", {
        batchId: "batch-abc",
        rows: [{ key: "a", sheetId: "sheet-a", address: 1 }],
        route: { unitAddress: 1, protocol: "tcp" },
      }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.readAllRows).toHaveBeenCalledWith(
      [{ key: "a", sheetId: "sheet-a", address: 1 }],
      "batch-abc",
      { unitAddress: 1, protocol: "tcp" },
    );
    if (result.type === "response") {
      expect(result.payload).toMatchObject({ summary: { batchId: "b-1" } });
    }
  });

  it("accepts row revocation without cancelling an unrelated batch", async () => {
    const session = makeSession();
    const result = await handleRequest(
      request("session-revoke-rows", { rowIds: ["row-123"] }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.cancelBatch).not.toHaveBeenCalled();
  });

  it("session-batch-cancel 按 batchId 调用 cancelBatch", async () => {
    const session = makeSession();
    const result = await handleRequest(
      request("session-batch-cancel", { batchId: "batch-abc" }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("response");
    expect(session.cancelBatch).toHaveBeenCalledWith("batch-abc");
  });

  it("session-tcp-connect 失败时返回结构化错误", async () => {
    const session = makeSession({
      connectTcp: vi.fn(async () => ({
        ok: false as const,
        error: {
          code: "TCP_CONNECTION_FAILED",
          category: "connection" as const,
          severity: "error" as const,
          retryable: true,
          userMessageKey: "errors.tcpConnectionFailed",
          technicalMessage: "refused",
        },
      })),
    });
    const result = await handleRequest(
      request("session-tcp-connect", { profile: tcpProfile }),
      makeDeps({ session }),
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("TCP_CONNECTION_FAILED");
    }
  });

  it("save-text-file 转发主进程落盘并返回 saved 响应（2026-08-28）", async () => {
    const saveTextFile = vi.fn(async () => ok({ saved: true, filePath: "C:\\logs\\comm-log.csv" }));
    const result = await handleRequest(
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
    const result = await handleRequest(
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
    const result = await handleRequest(
      request("open-text-file", { format: "csv", suggestedName: "registers.csv" }),
      makeDeps({ openTextFile }),
    );
    expect(openTextFile).toHaveBeenCalledWith({ format: "csv", suggestedName: "registers.csv" });
    expect(result).toMatchObject({ type: "response", payload: file });
  });

  it("open-text-file 转发主进程读取并返回 content 响应（2026-08-29）", async () => {
    const openTextFile = vi.fn(async () => ok({ content: '{"schemaVersion":4}' }));
    const result = await handleRequest(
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
    const result = await handleRequest(request("open-text-file", {}), makeDeps({ openTextFile }));
    expect(result.type).toBe("response");
    expect(openTextFile).toHaveBeenCalledWith(undefined);
    if (result.type === "response") {
      expect(result.payload).toEqual({ content: null });
    }
  });

  it("open-text-file 用户取消时原样返回 content:null（非错误，2026-08-29）", async () => {
    const openTextFile = vi.fn(async () => ok({ content: null }));
    const result = await handleRequest(request("open-text-file", {}), makeDeps({ openTextFile }));
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual({ content: null });
    }
  });

  it("workspace-load 转发主进程文件仓储并返回序列化 content（2026-08-30）", async () => {
    // createEmptyWorkspace 含 Date.now()/随机 id（非确定性），用固定实例比对序列化结果。
    const fixed = { ...createEmptyWorkspace(), name: "LoadFixed" };
    const workspace = makeWorkspaceRepo({
      load: vi.fn(async () => ok(fixed)),
    });
    const result = await handleRequest(request("workspace-load", {}), makeDeps({ workspace }));
    expect(result.type).toBe("response");
    expect(workspace.load).toHaveBeenCalled();
    if (result.type === "response") {
      expect(result.payload).toEqual({
        content: serializeWorkspace(fixed),
        recoveryInfo: null,
      });
    }
  });

  it("workspace-load 仓储失败时错误投影 category/userMessageKey 原样往返", async () => {
    const workspace = makeWorkspaceRepo({
      load: vi.fn(async () =>
        fail(
          createMamepError({
            code: "PERSISTENCE_LOAD_FAILED",
            category: "persistence",
            userMessageKey: "errors.persistenceError",
            technicalMessage: "boom",
          }),
        ),
      ),
    });
    const result = await handleRequest(request("workspace-load", {}), makeDeps({ workspace }));
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("PERSISTENCE_LOAD_FAILED");
      expect(result.payload.category).toBe("persistence");
      expect(result.payload.userMessageKey).toBe("errors.persistenceError");
    }
  });

  it("workspace-save 合法 content 经 JSON.parse + parseWorkspace 校验后落盘（2026-08-30）", async () => {
    const workspace = makeWorkspaceRepo();
    const source = { ...createEmptyWorkspace(), name: "SaveMe" };
    const content = serializeWorkspace(source);
    const result = await handleRequest(
      request("workspace-save", { content }),
      makeDeps({ workspace }),
    );
    expect(result.type).toBe("response");
    expect(workspace.save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "SaveMe",
        schemaVersion: workspaceSchemaVersion,
      }),
    );
  });

  it("workspace-save 非法 content 返回校验错误且不落盘（2026-08-30）", async () => {
    const workspace = makeWorkspaceRepo();
    const result = await handleRequest(
      request("workspace-save", { content: "{ not-json" }),
      makeDeps({ workspace }),
    );
    expect(result.type).toBe("error");
    expect(workspace.save).not.toHaveBeenCalled();
    if (result.type === "error") {
      expect(result.payload.category).toBe("persistence");
    }
  });

  it("workspace-clear 清除主进程文件仓储（2026-08-30）", async () => {
    const workspace = makeWorkspaceRepo();
    const result = await handleRequest(request("workspace-clear", {}), makeDeps({ workspace }));
    expect(result.type).toBe("response");
    expect(workspace.clear).toHaveBeenCalled();
  });

  it("workspace-create-backup 转发主进程文件仓储备份", async () => {
    const workspace = makeWorkspaceRepo();
    const result = await handleRequest(
      request("workspace-create-backup", {}),
      makeDeps({ workspace }),
    );
    expect(result.type).toBe("response");
    expect(workspace.createBackup).toHaveBeenCalled();
  });
});
