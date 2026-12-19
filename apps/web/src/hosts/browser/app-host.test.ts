/**
 * BrowserAppHost 通信日志与生命周期：
 * - 一次读取恰好产生 1 条 request + 1 条 response（Comm Log 无重复的会话层保证，
 *   与 VscodeAppHost/ElectronAppHost 的 dispose 语义共同保证一次读取只记录一次收发）；
 * - dispose 清空本地订阅集合（StrictMode 双挂载回归：旧 host 不再收到事件）。
 */
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  createDefaultRtuProfile,
  RegisterAddress,
  createEmptyWorkspace,
  ok,
  basicTablesProtocolId,
} from "@mamep2026/domain";
import {
  createCodecRegistry,
  registerBasicTablesCodecs,
  type CommunicationLogEvent,
} from "@mamep2026/communication";
import { RegisterTableService } from "@mamep2026/register-table";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import { BrowserAppHost } from "./AppHost";

function makeMockHost(): BrowserAppHost {
  return new BrowserAppHost({
    platform: null,
    repository: new InMemoryWorkspaceRepository(),
    mockTransport: true,
  });
}

function makeRow(address: number) {
  const row = RegisterTableService.createRow();
  const addr = RegisterAddress.create(address);
  if (addr.ok) row.addressValue = addr.value;
  row.cellText = "";
  return row;
}

describe("BrowserAppHost 通信日志（一次读取 = 一次收发）", () => {
  it.each([
    "rtu",
    "modbus-basic-tables:coil",
    "modbus-basic-tables:discrete-input",
    "modbus-basic-tables:input-register",
  ])("logs every core table after connecting with %s", async (protocol) => {
    const codecRegistry = createCodecRegistry();
    registerBasicTablesCodecs(codecRegistry);
    const host = new BrowserAppHost({
      platform: null,
      repository: new InMemoryWorkspaceRepository(),
      mockTransport: true,
      codecRegistry,
    });
    const logs: CommunicationLogEvent[] = [];
    host.subscribeCommLog((event) => logs.push(event));
    try {
      expect(
        (await host.connect(createDefaultRtuProfile(), null, { protocol })).ok,
      ).toBe(true);
      for (const [type, functionCode] of [
        ["coil", 1],
        ["discrete-input", 2],
        ["input-register", 4],
        ["holding-register", 3],
      ] as const) {
        logs.length = 0;
        const route = {
          unitAddress: 1,
          protocol:
            type === "holding-register" ? "rtu" : basicTablesProtocolId(type),
        };
        const row = makeRow(1);
        row.dataType =
          type === "coil" || type === "discrete-input" ? "bool" : "uint16";
        expect(await host.readRow(row, route)).toMatchObject({ ok: true });
        expect(logs.map((event) => event.direction)).toEqual([
          "request",
          "response",
        ]);
        for (const event of logs) {
          expect(event.bytes[1]).toBe(functionCode);
          expect(event.functionCode).toBe(functionCode);
          expect(event.protocol).toBe(route.protocol);
          expect(event.bytes.length).toBeGreaterThan(0);
          expect(event.status).toBe("success");
        }
        if (type === "coil") {
          logs.length = 0;
          row.cellText = "1";
          expect(
            (
              await host.writeRow(
                row,
                {
                  writeVerify: { mode: "immediate", delayMs: null },
                },
                route,
              )
            ).ok,
          ).toBe(true);
          expect(
            logs.map((event) => [event.direction, event.bytes[1]]),
          ).toEqual([
            ["request", 15],
            ["response", 15],
            ["request", 1],
            ["response", 1],
          ]);
        }
      }
    } finally {
      await host.dispose();
    }
  });

  it("mock 传输下一次读取产生恰好 1 条 request + 1 条 response", async () => {
    const host = makeMockHost();
    const logs: CommunicationLogEvent[] = [];
    host.subscribeCommLog((e) => logs.push(e));
    const connected = await host.connect(createDefaultRtuProfile(), null);
    expect(connected.ok).toBe(true);
    const result = await host.readRow(makeRow(1));
    expect(result.ok).toBe(true);
    expect(logs.filter((e) => e.direction === "request")).toHaveLength(1);
    expect(logs.filter((e) => e.direction === "response")).toHaveLength(1);
  });
});

describe("BrowserAppHost 生命周期（dispose，2026-08-23）", () => {
  it("dispose 清空本地订阅：之后连接状态变化不再投递", async () => {
    const host = makeMockHost();
    const states: string[] = [];
    host.subscribeConnectionState((s) => states.push(s));
    await host.dispose();
    await host.connect(createDefaultRtuProfile(), null);
    expect(states).toEqual([]);
  });

  it("dispose 幂等：重复调用不抛错", async () => {
    const host = makeMockHost();
    await host.dispose();
    await host.dispose();
  });
});

describe("BrowserAppHost 通信日志 CSV 导出（2026-08-28，PRD §8.3 P1）", () => {
  it("saveTextFile 经 Blob 触发浏览器下载并返回 saved:true", async () => {
    const host = makeMockHost();
    const createObjectURL = vi.fn(() => "blob:mock-url");
    const revokeObjectURL = vi.fn();
    const click = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = createObjectURL as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as typeof URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = click;
    try {
      const result = await host.saveTextFile({
        suggestedName: "comm-log-rtu-20260828-102030.csv",
        content: "seq,timestamp\r\n",
        mimeType: "text/csv",
      });
      expect(result).toEqual({
        ok: true,
        value: { saved: true, filePath: null },
      });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      HTMLAnchorElement.prototype.click = originalClick;
    }
  });

  it("saveTextFile 失败时返回结构化错误", async () => {
    const host = makeMockHost();
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = (() => {
      throw new Error("createObjectURL denied");
    }) as typeof URL.createObjectURL;
    try {
      const result = await host.saveTextFile({
        suggestedName: "comm-log.csv",
        content: "x",
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("SAVE_TEXT_FILE_FAILED");
    } finally {
      URL.createObjectURL = originalCreate;
    }
  });
});

describe("BrowserAppHost 工作区导入端口（2026-08-29，PRD §8.3 P1）", () => {
  it("openTextFile 按能力矩阵返回能力错误（浏览器走客户端文件选择）", async () => {
    const host = makeMockHost();
    expect(host.capabilities.workspaceImport).toBe("upload");
    expect(host.capabilities.workspaceExport).toBe("download");
    const result = await host.openTextFile({ suggestedName: "x.json" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("OPEN_TEXT_FILE_UNSUPPORTED");
      expect(result.error.category).toBe("capability");
    }
  });
});

describe("BrowserAppHost 浏览器兼容性检测（2026-09-02，PRD §8.3 / §15.7）", () => {
  function makeRealHost(env: {
    serial: unknown;
    isSecureContext: boolean;
  }): BrowserAppHost {
    return new BrowserAppHost({
      platform: null,
      repository: new InMemoryWorkspaceRepository(),
      mockTransport: false,
      compatibilityEnv: env,
    });
  }

  it("注入无 Web Serial 环境：不可用且 supportsWebSerial=false", () => {
    const host = makeRealHost({ serial: undefined, isSecureContext: true });
    expect(host.browserCompatibility.usable).toBe(false);
    expect(host.browserCompatibility.issues).toContain("web-serial-missing");
    expect(host.supportsWebSerial()).toBe(false);
  });

  it("注入完整环境：可用且 supportsWebSerial=true", () => {
    const host = makeRealHost({ serial: {}, isSecureContext: true });
    expect(host.browserCompatibility.usable).toBe(true);
    expect(host.browserCompatibility.issues).toEqual([]);
    expect(host.supportsWebSerial()).toBe(true);
  });

  it("非安全上下文：标记 insecure-context（即使 Web Serial 存在）", () => {
    const host = makeRealHost({ serial: {}, isSecureContext: false });
    expect(host.browserCompatibility.usable).toBe(false);
    expect(host.browserCompatibility.issues).toContain("insecure-context");
    expect(host.supportsWebSerial()).toBe(true);
  });

  it("mock 模式：即使无 Web Serial 也视为全部可用（dev 模拟传输）", () => {
    const host = new BrowserAppHost({
      platform: null,
      repository: new InMemoryWorkspaceRepository(),
      mockTransport: true,
      compatibilityEnv: { serial: undefined, isSecureContext: true },
    });
    expect(host.browserCompatibility.usable).toBe(true);
    expect(host.supportsWebSerial()).toBe(true);
  });
});

describe("workspace recovery save isolation", () => {
  it("discards saves from before and during a delayed recovery", async () => {
    const restored = { ...createEmptyWorkspace(), name: "Restored" };
    let finishRecovery: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      finishRecovery = resolve;
    });
    const repository = Object.assign(new InMemoryWorkspaceRepository(), {
      recover: async () => {
        await barrier;
        return ok(restored);
      },
    });
    const save = vi.spyOn(repository, "save");
    const host = new BrowserAppHost({
      platform: null,
      repository,
      mockTransport: true,
    });
    try {
      host.scheduleSave({ ...createEmptyWorkspace(), name: "Before" });
      const result = host.recoverWorkspace();
      host.scheduleSave({ ...createEmptyWorkspace(), name: "During" });
      finishRecovery?.();
      expect((await result).ok).toBe(true);
      await host.flush();
      expect(save).not.toHaveBeenCalled();
      host.scheduleSave(restored);
      await host.flush();
      expect(save).toHaveBeenCalledExactlyOnceWith(restored);
    } finally {
      await host.dispose();
    }
  });
});
