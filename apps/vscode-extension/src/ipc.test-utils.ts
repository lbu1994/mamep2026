import { vi } from "vitest";
import {
  HOST_MESSAGE_PROTOCOL_VERSION,
  vscodeCapabilities,
  type HostRequestMessage,
} from "@mamep2026/platform-api";
import { ok } from "@mamep2026/domain";
import type { ConnectionState } from "@mamep2026/communication";
import { createEmptyPluginStoreData } from "@mamep2026/plugin-api/host";
import { type IpcDeps, type VscodeSessionLike } from "./ipc";

export function request(
  kind: HostRequestMessage["kind"],
  payload: Record<string, unknown> = {},
  messageId = "req-1",
): HostRequestMessage {
  // 测试夹具：payload 形状按 kind 由调用方保证，handleVscodeInvoke 内部会经 Zod 校验。
  return {
    protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
    type: "request",
    messageId,
    kind,
    payload,
  } as HostRequestMessage;
}

export function makeSession(overrides: Partial<VscodeSessionLike> = {}): VscodeSessionLike {
  return {
    enumerateSerialPorts: vi.fn(async () => ok([])),
    connect: vi.fn(async () => ok(undefined)),
    connectTcp: vi.fn(async () => ok(undefined)),
    disconnect: vi.fn(async () => ok(undefined)),
    getConnectionState: vi.fn(() => "disconnected" as ConnectionState),
    setSlaveAddress: vi.fn(),
    setUnitId: vi.fn(),
    setAddressTransform: vi.fn(),
    readRow: vi.fn(async () => ok(0x1234)),
    writeRow: vi.fn(async () => ok({ kind: "write-succeeded-no-verify" as const })),
    readAllRows: vi.fn(() => ({
      promise: Promise.resolve(
        ok({
          batchId: "b-1",
          totalRows: 1,
          eligibleRows: 1,
          successCount: 1,
          failureCount: 0,
          skippedCount: 0,
          cancelledCount: 0,
          startedAt: 0,
          completedAt: 1,
          durationMs: 1,
        }),
      ),
      cancel: vi.fn(),
    })),
    cancelBatch: vi.fn(),
    updatePollingTargets: vi.fn(),
    startPolling: vi.fn(),
    stopPolling: vi.fn(),
    traceStart: vi.fn(),
    traceStop: vi.fn(),
    dispose: vi.fn(async () => undefined),
    ...overrides,
  };
}

export function makeDeps(overrides: Partial<IpcDeps> = {}): IpcDeps {
  return {
    workspace: {
      load: vi.fn(async () => ok({ content: "{}", recoveryInfo: null })),
      save: vi.fn(async () => ok(null)),
      clear: vi.fn(async () => ok(null)),
      createBackup: vi.fn(async () => ok(null)),
      recover: vi.fn(async () => ok({ content: "{}", recoveryInfo: null })),
    },
    appVersion: () => "0.0.0-test",
    capabilities: () => vscodeCapabilities,
    colorTheme: () => "dark",
    isDev: () => true,
    dropFakeTcpClients: () => false,
    clipboardWriteText: vi.fn(async () => undefined),
    clipboardReadText: vi.fn(async () => "from-clip"),
    session: makeSession(),
    sessionStats: () => ({ requestFrames: 0, responseFrames: 0 }),
    saveTextFile: vi.fn(async () => ok({ saved: true, filePath: "C:\\logs\\comm-log.csv" })),
    openTextFile: vi.fn(async () => ok({ content: null })),
    pluginStore: {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
    },
    ...overrides,
  };
}
