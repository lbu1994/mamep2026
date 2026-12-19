import type { HostPluginSnapshot } from "@mamep2026/plugin-api/host";
import { describe, expect, it, vi } from "vitest";
import type { Result } from "@mamep2026/domain";
import type { MamepHostEvent } from "@mamep2026/platform-api";
import { createFakeBridge, makeHost } from "./vscode-app-host.test-utils";

describe("VscodeAppHost 生命周期（dispose / StrictMode 双挂载回归，2026-08-23）", () => {
  /** 构造一条 comm-log 桥事件（与宿主协议契约一致）。 */
  function commLogEvent(): MamepHostEvent {
    return {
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
    };
  }

  it("dispose 退订桥事件：之后同一桥不再向旧 host 投递 comm-log", async () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeHost(bridge);
    const logs: number[][] = [];
    host.subscribeCommLog((e) => logs.push(Array.from(e.bytes)));
    await host.dispose();
    emit(commLogEvent());
    expect(logs).toEqual([]);
  });

  it("StrictMode 双挂载不重复投递：dispose 旧 host 后同一桥事件只到达新 host 一次", async () => {
    const { bridge, emit } = createFakeBridge();
    const logs: number[][] = [];
    // 第一次挂载（StrictMode effect 第一次执行）→ cleanup 仅 dispose（App.tsx 语义）。
    const host1 = makeHost(bridge);
    host1.subscribeCommLog((e) => logs.push(Array.from(e.bytes)));
    await host1.dispose();
    // 第二次挂载：新 host 再次订阅同一桥。
    const host2 = makeHost(bridge);
    host2.subscribeCommLog((e) => logs.push(Array.from(e.bytes)));
    emit(commLogEvent());
    // 只允许当前 host 投递：仅 host2 → 1 条。
    expect(logs).toHaveLength(1);
  });

  it("dispose 清空本地订阅集合：connection-state 不再投递", async () => {
    const { bridge, emit } = createFakeBridge();
    const host = makeHost(bridge);
    const states: string[] = [];
    host.subscribeConnectionState((s) => states.push(s));
    await host.dispose();
    emit({ kind: "connection-state", payload: { state: "interrupted" } });
    expect(states).toEqual([]);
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
    const host = makeHost(bridge);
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
    expect(host.capabilities.protocolExtensions).toContain("bridge-vendor:vendor-protocol");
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
  const host = makeHost(bridge);
  expect(await host.cleanupUnsupportedPlugins()).toEqual({
    ok: true,
    value: { removed: 1 },
  });
  expect(bridge.pluginStoreCleanup).toHaveBeenCalledTimes(1);
  expect(bridge.hostPluginState).toHaveBeenCalledTimes(1);
  await host.dispose();
});
