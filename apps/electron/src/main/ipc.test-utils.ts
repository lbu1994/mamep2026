import { vi } from "vitest";
import type { ConnectionState } from "@mamep2026/communication";
import { createEmptyWorkspace, ok } from "@mamep2026/domain";
import { serializeWorkspace } from "@mamep2026/workspace";
import type { WorkspaceRepositoryPort } from "@mamep2026/workspace";
import { createEmptyPluginStoreData } from "@mamep2026/plugin-api/host";
import { HOST_MESSAGE_PROTOCOL_VERSION, type HostRequestMessage } from "@mamep2026/platform-api";
import { type ElectronSessionLike, type IpcDeps } from "./ipc";

export function request(
  kind: HostRequestMessage["kind"],
  payload: Record<string, unknown> = {},
  messageId = "req-1",
): HostRequestMessage {
  // 测试夹具：payload 形状按 kind 由调用方保证，handleInvoke 内部会经 Zod 校验。
  return {
    protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
    type: "request",
    messageId,
    kind,
    payload,
  } as HostRequestMessage;
}

export function makeSession(overrides: Partial<ElectronSessionLike> = {}): ElectronSessionLike {
  return {
    connectTcp: vi.fn(async () => ok(undefined)),
    disconnect: vi.fn(async () => ok(undefined)),
    setUnitId: vi.fn(),
    getConnectionState: vi.fn(() => "disconnected" as ConnectionState),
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

export function makeWorkspaceRepo(
  overrides: Partial<WorkspaceRepositoryPort> = {},
): WorkspaceRepositoryPort {
  return {
    load: vi.fn(async () => ok(createEmptyWorkspace())),
    save: vi.fn(async () => ok(undefined)),
    clear: vi.fn(async () => ok(undefined)),
    reset: vi.fn(async () => ok(undefined)),
    export: vi.fn(async () => ok(serializeWorkspace(createEmptyWorkspace()))),
    import: vi.fn(async () => ok(undefined)),
    createBackup: vi.fn(async () => ok(undefined)),
    getRecoveryInfo: vi.fn(() => null),
    ...overrides,
  };
}

export function makeDeps(overrides: Partial<IpcDeps> = {}): IpcDeps {
  return {
    appVersion: () => "0.0.0-test",
    isPackaged: () => false,
    windowCount: () => 2,
    connectionState: () => "disconnected",
    uptimeMs: () => 123,
    clipboardWriteText: vi.fn(),
    clipboardReadText: () => "from-clip",
    resolveSerialPortSelection: vi.fn(() => false),
    session: makeSession(),
    saveTextFile: vi.fn(async () => ok({ saved: true, filePath: "C:\\logs\\comm-log.csv" })),
    openTextFile: vi.fn(async () => ok({ content: null })),
    workspace: makeWorkspaceRepo(),
    pluginStore: {
      load: vi.fn(async () => ok(createEmptyPluginStoreData())),
      save: vi.fn(async () => ok(undefined)),
    },
    ...overrides,
  };
}
