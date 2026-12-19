/**
 * WinFormAppHost TCP 路由单测（apps/web 组合根）。
 * 覆盖：readRow 经字节桥发出 Modbus TCP FC03 帧（单元号 / 地址 / 数量正确）、setSlaveAddress 改变后续帧的单元号、
 * 连接失败不进入 connected、远端断开回到 disconnected、订阅取消后不再收到状态、dispose 复位。
 * 传输桥注入 `platform-android/testing` 的 FakeTransportBridge（与 WebView2 桥实现同一契约）。
 */
import { describe, expect, it } from "vitest";
import {
  createEmptyRow,
  createTcpConnectionProfile,
  RegisterAddress,
  type CoreSheetType,
  type RegisterRow,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import { decodeBase64ToBytes } from "@mamep2026/platform-android";
import { FakeTransportBridge } from "@mamep2026/platform-android/testing";
import { WinFormAppHost } from "./winform-app-host";

async function flushMicrotasks(times = 12): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

function makeRow(address: number, sheetType: CoreSheetType = "holding-register"): RegisterRow {
  const row = createEmptyRow(sheetType);
  const parsed = RegisterAddress.create(address);
  row.addressValue = parsed.ok ? parsed.value : null;
  return row;
}

function tcpProfile(overrides: Partial<TcpConnectionProfile> = {}): TcpConnectionProfile {
  const created = createTcpConnectionProfile({ host: "192.168.1.10", port: 502, unitId: 1 });
  if (!created.ok) throw new Error("test fixture invalid");
  return { ...created.value, ...overrides };
}

function createHost(bridge = new FakeTransportBridge()): { host: WinFormAppHost; bridge: FakeTransportBridge } {
  return {
    bridge,
    host: new WinFormAppHost({
      bridge,
      platform: null,
      repository: new InMemoryWorkspaceRepository(),
      mockTransport: false,
    }),
  };
}

/** 取出第 index 次经桥写出的字节（桥契约为 base64）。 */
function sentFrame(bridge: FakeTransportBridge, index: number): Uint8Array {
  const encoded = bridge.writeCalls[index];
  if (encoded === undefined) throw new Error(`no bridge write at index ${index}`);
  const decoded = decodeBase64ToBytes(encoded);
  if (!decoded.ok) throw new Error("bridge write is not valid base64");
  return decoded.value;
}

describe("WinFormAppHost 读写经字节桥", () => {
  it("readRow 发出 Modbus TCP FC03 帧：MBAP 单元号、功能码、起始地址与数量正确", async () => {
    const { host, bridge } = createHost();
    await host.connectTcp(tcpProfile());

    // 保持寄存器走核心 TCP 路由（protocol "tcp"，与 fallbackRoute 一致）；基础表才使用 modbus-basic-tables:<type>。
    void host.readRow(makeRow(10), { protocol: "tcp", unitAddress: 1 });
    await flushMicrotasks();

    const frame = sentFrame(bridge, 0);
    expect(frame).toHaveLength(12);
    expect(frame[6]).toBe(1); // MBAP unit id
    expect(frame[7]).toBe(0x03); // FC03 读保持寄存器
    expect(frame[8]).toBe(0); // 起始地址高字节
    expect(frame[9]).toBe(10); // 起始地址低字节
    expect(frame[10]).toBe(0); // 数量高字节
    expect(frame[11]).toBe(1); // 数量低字节
  });

  it("setSlaveAddress 后，未指定路由的读取帧使用新的单元号", async () => {
    const { host, bridge } = createHost();
    await host.connectTcp(tcpProfile());

    host.setSlaveAddress(5);
    void host.readRow(makeRow(10));
    await flushMicrotasks();

    expect(sentFrame(bridge, 0)[6]).toBe(5);
  });
});

describe("WinFormAppHost 连接生命周期", () => {
  it("桥打开失败 → 连接失败且状态保持 disconnected", async () => {
    const { host, bridge } = createHost();
    bridge.openError = { code: "TCP_CONNECT_FAILED", message: "connection refused" };

    const result = await host.connectTcp(tcpProfile());

    expect(result.ok).toBe(false);
    expect(host.getConnectionState()).toBe("disconnected");
  });

  it("远端断开（closed 事件）→ 状态进入 interrupted（会话随后自动重连，不等同于 disconnected）", async () => {
    const { host, bridge } = createHost();
    await host.connectTcp(tcpProfile());
    expect(host.getConnectionState()).toBe("connected");

    bridge.emitClosed({ code: "REMOTE_CLOSED", message: "peer closed the connection" });
    await flushMicrotasks();

    expect(host.getConnectionState()).toBe("interrupted");
  });

  it("订阅连接状态：TCP 状态变化被派发；取消订阅后不再收到", async () => {
    const { host } = createHost();
    const states: string[] = [];
    const unsubscribe = host.subscribeConnectionState((state) => {
      states.push(state);
    });

    await host.connectTcp(tcpProfile());
    expect(states).toContain("connected");

    unsubscribe();
    const countBeforeDisconnect = states.length;
    await host.disconnect();
    expect(states).toHaveLength(countBeforeDisconnect);
  });

  it("dispose 后状态复位为 disconnected", async () => {
    const { host } = createHost();
    await host.connectTcp(tcpProfile());

    await host.dispose();

    expect(host.getConnectionState()).toBe("disconnected");
  });
});
