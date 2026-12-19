/**
 * 安全 IPC 处理核心单测。
 * handleRequest/handleInvoke 为异步（主进程 TCP 会话承载两端 TCP 接线）。
 */
import { describe, expect, it, vi } from "vitest";
import { HOST_MESSAGE_PROTOCOL_VERSION, electronCapabilities } from "@mamep2026/platform-api";
import { handleInvoke, handleRequest } from "./ipc";
import { request, makeDeps } from "./ipc.test-utils";

describe("handleInvoke（安全 IPC 分发）", () => {
  it("get-capabilities 返回 Electron 能力矩阵（RTU/TCP 已接线）", async () => {
    const result = await handleInvoke(request("get-capabilities"), {
      isSenderMainWindow: true,
      deps: makeDeps(),
    });
    expect(result).toEqual({
      protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
      type: "response",
      messageId: "req-1",
      kind: "get-capabilities",
      ok: true,
      payload: electronCapabilities,
    });
    expect(electronCapabilities.modbusTcp).toBe(true);
  });

  it("get-app-version 返回注入的版本", async () => {
    const result = await handleInvoke(request("get-app-version"), {
      isSenderMainWindow: true,
      deps: makeDeps(),
    });
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toBe("0.0.0-test");
    }
  });

  it("copy-text-to-clipboard 调用剪贴板写入并返回 ok", async () => {
    const deps = makeDeps();
    const result = await handleInvoke(request("copy-text-to-clipboard", { text: "hi" }), {
      isSenderMainWindow: true,
      deps,
    });
    expect(deps.clipboardWriteText).toHaveBeenCalledWith("hi");
    expect(result.type).toBe("response");
  });

  it("read-text-from-clipboard 返回剪贴板读取值", async () => {
    const result = await handleInvoke(request("read-text-from-clipboard"), {
      isSenderMainWindow: true,
      deps: makeDeps(),
    });
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toBe("from-clip");
    }
  });

  it("debug:get-state 在未打包时返回主进程状态", async () => {
    const result = await handleInvoke(request("debug:get-state"), {
      isSenderMainWindow: true,
      deps: makeDeps(),
    });
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toMatchObject({
        platform: "electron",
        appVersion: "0.0.0-test",
        packaged: false,
        windowCount: 2,
        connectionState: "disconnected",
        uptimeMs: 123,
      });
    }
  });

  it("debug:get-state 在打包构建时禁用", async () => {
    const result = await handleInvoke(request("debug:get-state"), {
      isSenderMainWindow: true,
      deps: makeDeps({ isPackaged: () => true }),
    });
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("DEBUG_PROBE_DISABLED");
    }
  });

  it("未知 kind 被拒绝（HOST_MESSAGE_INVALID）", async () => {
    const result = await handleInvoke(
      {
        protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
        type: "request",
        messageId: "req-x",
        kind: "execute-arbitrary-command",
        payload: {},
      },
      { isSenderMainWindow: true, deps: makeDeps() },
    );
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_INVALID");
      expect(result.messageId).toBe("req-x");
    }
  });

  it("非法 payload 被拒绝（copy 缺 text）", async () => {
    const result = await handleInvoke(request("copy-text-to-clipboard", {}), {
      isSenderMainWindow: true,
      deps: makeDeps(),
    });
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_INVALID");
    }
  });

  it("非主窗口发送者被拒绝", async () => {
    const result = await handleInvoke(request("get-capabilities", {}, "req-other"), {
      isSenderMainWindow: false,
      deps: makeDeps(),
    });
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_SENDER_REJECTED");
      expect(result.messageId).toBe("req-other");
    }
  });

  it("无法解析的消息仍尽力回填 messageId", async () => {
    const result = await handleInvoke("not-an-object", {
      isSenderMainWindow: false,
      deps: makeDeps(),
    });
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_SENDER_REJECTED");
      expect(result.messageId).toBe("");
    }
  });
});

describe("handleRequest（直接分发）", () => {
  it("能力矩阵与 Electron 能力一致（RTU/TCP 支持 / enumerated 下拉选择）", async () => {
    const result = await handleRequest(request("get-capabilities"), makeDeps());
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.payload).toEqual(electronCapabilities);
      expect(result.payload).toMatchObject({
        modbusRtu: true,
        modbusTcp: true,
        serialPorts: "enumerated",
      });
    }
  });

  it("select-serial-port：解析挂起选择成功返回 ok(null)", async () => {
    const resolveSerialPortSelection = vi.fn(() => true);
    const deps = makeDeps({ resolveSerialPortSelection });
    const result = await handleRequest(request("select-serial-port", { portId: "p1" }), deps, {
      tag: "wc",
    });
    expect(resolveSerialPortSelection).toHaveBeenCalledWith("p1", {
      tag: "wc",
    });
    expect(result.type).toBe("response");
    if (result.type === "response") {
      expect(result.kind).toBe("select-serial-port");
      expect(result.payload).toBeNull();
    }
  });

  it("select-serial-port：空串 portId（取消）同样解析挂起选择", async () => {
    const resolveSerialPortSelection = vi.fn(() => true);
    const deps = makeDeps({ resolveSerialPortSelection });
    const result = await handleRequest(request("select-serial-port", { portId: "" }), deps, {
      tag: "wc",
    });
    expect(resolveSerialPortSelection).toHaveBeenCalledWith("", {
      tag: "wc",
    });
    expect(result.type).toBe("response");
  });

  it("select-serial-port：无挂起选择返回 SERIAL_PICKER_NOT_ACTIVE", async () => {
    const result = await handleRequest(request("select-serial-port", { portId: "p1" }), makeDeps());
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("SERIAL_PICKER_NOT_ACTIVE");
    }
  });

  it("select-serial-port：经 handleInvoke 完整链路（发送者校验 + Zod + 分发）", async () => {
    const resolveSerialPortSelection = vi.fn(() => true);
    const deps = makeDeps({ resolveSerialPortSelection });
    const result = await handleInvoke(request("select-serial-port", { portId: "p2" }), {
      isSenderMainWindow: true,
      sender: { tag: "wc" },
      deps,
    });
    expect(result.type).toBe("response");
    expect(resolveSerialPortSelection).toHaveBeenCalledWith("p2", {
      tag: "wc",
    });
  });

  it("select-serial-port：非法 payload 被拒绝（缺 portId）", async () => {
    const result = await handleInvoke(request("select-serial-port", {}), {
      isSenderMainWindow: true,
      deps: makeDeps(),
    });
    expect(result.type).toBe("error");
    if (result.type === "error") {
      expect(result.payload.code).toBe("HOST_MESSAGE_INVALID");
    }
  });
});
