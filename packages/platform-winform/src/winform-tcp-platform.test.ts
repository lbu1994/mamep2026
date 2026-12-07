import {
  createTcpConnectionProfile,
  type Result,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import { CapacitorTcpTransport } from "@mamep2026/platform-android";
import { FakeTransportBridge } from "@mamep2026/platform-android/testing";
import { describe, expect, it } from "vitest";
import { WinFormTcpPlatform } from "./winform-tcp-platform";

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}`);
  return result.value;
}

function profile(overrides: Partial<TcpConnectionProfile> = {}): TcpConnectionProfile {
  return {
    ...unwrap(createTcpConnectionProfile({ host: "192.168.1.10", port: 502, unitId: 1 })),
    ...overrides,
  };
}

describe("WinFormTcpPlatform", () => {
  it("返回尚未打开的 CapacitorTcpTransport", async () => {
    const platform = new WinFormTcpPlatform(new FakeTransportBridge());

    const transport = unwrap(await platform.openTcpTransport(profile()));

    expect(transport).toBeInstanceOf(CapacitorTcpTransport);
    expect(transport.isOpen()).toBe(false);
  });

  it("open 经字节桥携带 host / port / 连接超时", async () => {
    const bridge = new FakeTransportBridge();
    const transport = unwrap(
      await new WinFormTcpPlatform(bridge).openTcpTransport(
        profile({ host: "10.0.0.5", port: 1502, connectTimeoutMs: 4000 }),
      ),
    );

    expect((await transport.open()).ok).toBe(true);

    expect(bridge.openCalls).toEqual([{ host: "10.0.0.5", port: 1502, connectTimeoutMs: 4000 }]);
    expect(transport.isOpen()).toBe(true);
  });

  it("桥打开失败 → 失败结果（不静默成功）", async () => {
    const bridge = new FakeTransportBridge();
    bridge.openError = { code: "TCP_CONNECT_FAILED", message: "connection refused" };
    const transport = unwrap(await new WinFormTcpPlatform(bridge).openTcpTransport(profile()));

    const result = await transport.open();

    expect(result.ok).toBe(false);
    expect(transport.isOpen()).toBe(false);
  });

  it("非法 profile 在触达桥之前失败", async () => {
    const bridge = new FakeTransportBridge();

    const result = await new WinFormTcpPlatform(bridge).openTcpTransport(profile({ port: 0 }));

    expect(result.ok).toBe(false);
    expect(bridge.openCalls).toEqual([]);
  });
});
