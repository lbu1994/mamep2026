import { vi } from "vitest";
import type { PlatformCapabilities, Result } from "@mamep2026/domain";
import type {
  MamepHostEvent,
  OpenTextFileResponse,
  PluginStoreCleanupResponse,
  PluginStoreDataResponse,
  PluginStoreInspectResponse,
  PluginContributionQueryResponse,
  SaveTextFileResponse,
  SerialPortOption,
  SessionBatchReadResponse,
  SessionStateResponse,
  VscodeHostApi,
  VscodeHostDebugState,
  WriteOutcomePayload,
} from "@mamep2026/platform-api";
import { vscodeCapabilities } from "@mamep2026/platform-api";
import { type CssVarSource } from "@mamep2026/ui-theme";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import { VscodeAppHost } from "./vscode-app-host";

export function createFakeBridge(): {
  bridge: VscodeHostApi;
  emit: (event: MamepHostEvent) => void;
  copyCalls: string[];
} {
  const listeners = new Set<(event: MamepHostEvent) => void>();
  const copyCalls: string[] = [];
  const bridge: VscodeHostApi = {
    platform: "vscode",
    getCapabilities: vi.fn(async (): Promise<Result<PlatformCapabilities>> => ({
      ok: true,
      value: vscodeCapabilities,
    })),
    getAppVersion: vi.fn(async (): Promise<Result<string>> => ({
      ok: true,
      value: "0.0.0-test",
    })),
    copyTextToClipboard: vi.fn(async (text: string): Promise<Result<void>> => {
      copyCalls.push(text);
      return { ok: true, value: undefined };
    }),
    readTextFromClipboard: vi.fn(async (): Promise<Result<string | null>> => ({
      ok: true,
      value: null,
    })),
    selectSerialPort: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    getColorTheme: vi.fn(async (): Promise<Result<"light" | "dark">> => ({
      ok: true,
      value: "dark",
    })),
    onEvent: vi.fn((listener: (event: MamepHostEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    getDebugState: vi.fn(async (): Promise<Result<VscodeHostDebugState | null>> => ({
      ok: true,
      value: null,
    })),
    // ---- 工作区文件仓储（增 recoveryInfo/create-backup）：
    // Tests inject a repository unless they explicitly exercise the production host bridge.
    workspaceLoad: vi.fn(async (): Promise<Result<{ content: string; recoveryInfo: null }>> => ({
      ok: false,
      error: {
        code: "WORKSPACE_FILESYSTEM_UNSUPPORTED",
        category: "capability",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.capabilityUnsupported",
        technicalMessage: "unsupported",
      },
    })),
    workspaceSave: vi.fn(async (): Promise<Result<null>> => ({
      ok: false,
      error: {
        code: "WORKSPACE_FILESYSTEM_UNSUPPORTED",
        category: "capability",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.capabilityUnsupported",
        technicalMessage: "unsupported",
      },
    })),
    workspaceClear: vi.fn(async (): Promise<Result<null>> => ({
      ok: false,
      error: {
        code: "WORKSPACE_FILESYSTEM_UNSUPPORTED",
        category: "capability",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.capabilityUnsupported",
        technicalMessage: "unsupported",
      },
    })),
    workspaceCreateBackup: vi.fn(async (): Promise<Result<null>> => ({
      ok: false,
      error: {
        code: "WORKSPACE_FILESYSTEM_UNSUPPORTED",
        category: "capability",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.capabilityUnsupported",
        technicalMessage: "unsupported",
      },
    })),
    // ---- 插件存储桥（Extension Host globalState 持久化）----
    pluginStoreLoad: vi.fn(async (): Promise<Result<PluginStoreDataResponse>> => ({
      ok: true,
      value: { schemaVersion: 0, plugins: [] },
    })),
    pluginStoreSave: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    pluginStoreInspect: vi.fn(async (): Promise<Result<PluginStoreInspectResponse>> => ({
      ok: true,
      value: { unsupported: [] },
    })),
    pluginStoreCleanup: vi.fn(async (): Promise<Result<PluginStoreCleanupResponse>> => ({
      ok: true,
      value: { removed: 0 },
    })),
    // ---- 插件运行时桥（契约，测试不实际调用）----
    pluginRuntimeLoad: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    pluginRuntimeUnload: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    pluginRpc: vi.fn(async (): Promise<Result<unknown>> => ({
      ok: true,
      value: null,
    })),
    pluginContributionQuery: vi.fn(async (): Promise<Result<PluginContributionQueryResponse>> => ({
      ok: true,
      value: { points: [] },
    })),
    // ---- RTU 会话 RPC（VSCode 接线）----
    enumerateSerialPorts: vi.fn(async (): Promise<Result<SerialPortOption[]>> => ({
      ok: true,
      value: [{ portId: "COM4", label: "Fake (COM4)" }],
    })),
    sessionConnect: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionDisconnect: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionGetState: vi.fn(async (): Promise<Result<SessionStateResponse>> => ({
      ok: true,
      value: { connectionState: "disconnected" },
    })),
    sessionSetSlaveAddress: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionSetUnitId: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionSetAddressTransform: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionReadRow: vi.fn(async (): Promise<Result<number>> => ({
      ok: true,
      value: 0x1234,
    })),
    sessionWriteRow: vi.fn(async (): Promise<Result<WriteOutcomePayload>> => ({
      ok: true,
      value: { kind: "write-succeeded-no-verify" },
    })),
    sessionBatchRead: vi.fn(async (batchId: string): Promise<Result<SessionBatchReadResponse>> => ({
      ok: true,
      value: {
        summary: {
          batchId,
          totalRows: 1,
          eligibleRows: 1,
          successCount: 1,
          failureCount: 0,
          skippedCount: 0,
          cancelledCount: 0,
          startedAt: 0,
          completedAt: 1,
          durationMs: 1,
        },
      },
    })),
    sessionRevokeRows: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionBatchCancel: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionUpdatePollingTargets: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionPollingStart: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionPollingStop: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionTraceStart: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionTraceStop: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionTcpConnect: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    saveTextFile: vi.fn(async (): Promise<Result<SaveTextFileResponse>> => ({
      ok: true,
      value: { saved: true, filePath: null },
    })),
    openTextFile: vi.fn(async (): Promise<Result<OpenTextFileResponse>> => ({
      ok: true,
      value: { content: '{"schemaVersion":4}' },
    })),
  };
  return {
    bridge,
    emit: (event) => {
      for (const listener of listeners) listener(event);
    },
    copyCalls,
  };
}

export function makeHost(
  bridge: VscodeHostApi,
  options: {
    cssVarSource?: CssVarSource;
    scheduleFrame?: (cb: () => void) => void;
  } = {},
): VscodeAppHost {
  return new VscodeAppHost(bridge, {
    repository: new InMemoryWorkspaceRepository(),
    // node 环境无 DOM：注入空变量源 + 同步帧调度（生产走 getComputedStyle/rAF）。
    cssVarSource: options.cssVarSource ?? { getPropertyValue: () => "" },
    scheduleFrame: options.scheduleFrame ?? ((cb) => cb()),
  });
}

/** 构造带主题 CSS 变量读取源的 fake（可按需修改 map 模拟主题变化）。 */
export function themedCssVarSource(vars: Record<string, string>): CssVarSource {
  return { getPropertyValue: (name) => vars[name] ?? "" };
}
