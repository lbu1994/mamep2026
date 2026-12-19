/**
 * WinFormAppHost 单测（apps/web 组合根）。
 * 覆盖：平台标识与能力矩阵（TCP / 保持唤醒如实声明）、TCP 经字节桥打开并切换为 connected、
 * 通信属性为 TCP、断开后回到 disconnected、保持唤醒经桥转发。
 * 传输桥注入 `platform-android/testing` 的 FakeTransportBridge（与 WebView2 桥实现同一契约，无需 WebView2）。
 */
import { describe, expect, it } from "vitest";
import {
  createTcpConnectionProfile,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import { FakeTransportBridge } from "@mamep2026/platform-android/testing";
import { WinFormAppHost } from "./winform-app-host";

function tcpProfile(
  overrides: Partial<TcpConnectionProfile> = {},
): TcpConnectionProfile {
  const created = createTcpConnectionProfile({
    host: "192.168.1.10",
    port: 502,
    unitId: 1,
  });
  if (!created.ok) throw new Error("test fixture invalid");
  return { ...created.value, ...overrides };
}

function createHost(bridge = new FakeTransportBridge()): {
  host: WinFormAppHost;
  bridge: FakeTransportBridge;
} {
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

describe("WinFormAppHost 平台与能力", () => {
  it("标识为 winform，并如实声明 TCP 与保持唤醒，串口仍走浏览器授权", () => {
    const { host } = createHost();

    expect(host.platform).toBe("winform");
    expect(host.capabilities).toMatchObject({
      modbusRtu: true,
      modbusTcp: true,
      keepAwake: true,
      serialPorts: "browser-picker",
      hostPlugins: false,
    });
  });
});

describe("WinFormAppHost TCP 会话", () => {
  it("connectTcp 经字节桥打开连接，状态转为 connected，通信属性为 TCP", async () => {
    const { host, bridge } = createHost();

    const result = await host.connectTcp(tcpProfile());

    expect(result.ok).toBe(true);
    expect(bridge.openCalls).toHaveLength(1);
    expect(bridge.openCalls[0]).toMatchObject({
      host: "192.168.1.10",
      port: 502,
    });
    expect(host.getConnectionState()).toBe("connected");
    expect(host.getCommProperties()).toMatchObject({
      protocol: "tcp",
      portLabel: "192.168.1.10:502",
      connectionState: "connected",
    });
  });

  it("disconnect 后回到 disconnected", async () => {
    const { host } = createHost();
    await host.connectTcp(tcpProfile());

    const result = await host.disconnect();

    expect(result.ok).toBe(true);
    expect(host.getConnectionState()).toBe("disconnected");
  });

  it("TCP 活动时不向会话面暴露插件通信（与 Electron / Android TCP 路径一致）", async () => {
    const { host } = createHost();
    await host.connectTcp(tcpProfile());

    expect(host.getSession()).toBeNull();
  });
});

describe("WinFormAppHost 保持唤醒", () => {
  it("setKeepScreenOn 经字节桥转发给宿主", async () => {
    const { host, bridge } = createHost();

    host.setKeepScreenOn(true);
    host.setKeepScreenOn(false);
    await Promise.resolve();

    expect(bridge.keepScreenOnCalls).toEqual([true, false]);
  });
});
