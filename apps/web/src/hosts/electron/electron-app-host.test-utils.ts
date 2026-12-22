import { vi } from "vitest";
import type { PlatformCapabilities, Result } from "@mamep2026/domain";
import { RegisterAddress, type DataType } from "@mamep2026/domain";
import type {
  HostDebugState,
  MamepHostApi,
  MamepHostEvent,
  OpenTextFileResponse,
  PluginStoreCleanupResponse,
  PluginStoreDataResponse,
  PluginStoreInspectResponse,
  PluginContributionQueryResponse,
  SaveTextFileResponse,
  SessionBatchReadResponse,
  SessionStateResponse,
  WorkspaceLoadResponse,
  WriteOutcomePayload,
} from "@mamep2026/platform-api";
import type { Serial, SerialPort } from "@mamep2026/platform-web";
import { ScriptedModbusRtuDevice } from "@mamep2026/test-kit";
import { RegisterTableService } from "@mamep2026/register-table";

export function createFakeBridge(): {
  bridge: MamepHostApi;
  emit: (event: MamepHostEvent) => void;
  copyCalls: string[];
  serialSelectCalls: string[];
} {
  const listeners = new Set<(event: MamepHostEvent) => void>();
  const copyCalls: string[] = [];
  const serialSelectCalls: string[] = [];
  const bridge: MamepHostApi = {
    platform: "electron",
    getCapabilities: vi.fn(async (): Promise<Result<PlatformCapabilities>> => ({
      ok: true,
      value: {
        modbusRtu: true,
        modbusTcp: true,
        serialPorts: "enumerated",
        filesystem: "limited",
        clipboard: true,
        nodePlugins: false,
        webPlugins: true,
        logExport: "save-dialog",
        workspaceImport: "file",
        workspaceExport: "save-dialog",
        pluginInstall: "file",
        executablePlugins: true,
        hostPlugins: true,
        backgroundLifecycle: false,
        keepAwake: false,
        hardwareBack: false,
        protocolExtensions: ["vendor-protocol"],
        tableTypes: ["holding-register", "vendor-protocol:holding-register"],
      },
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
    selectSerialPort: vi.fn(async (portId: string): Promise<Result<null>> => {
      serialSelectCalls.push(portId);
      // 默认视为成功解析（测试按场景 resolve/reject 挂起的 requestPort）。
      return { ok: true, value: null };
    }),
    onEvent: vi.fn((listener: (event: MamepHostEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    getDebugState: vi.fn(async (): Promise<Result<HostDebugState | null>> => ({
      ok: true,
      value: null,
    })),
    // ---- 主进程 TCP 会话 RPC（两端 TCP 接线）----
    sessionTcpConnect: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionDisconnect: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    sessionGetState: vi.fn(async (): Promise<Result<SessionStateResponse>> => ({
      ok: true,
      value: { connectionState: "connected" },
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
      value: 0xabcd,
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
    saveTextFile: vi.fn(async (): Promise<Result<SaveTextFileResponse>> => ({
      ok: true,
      value: { saved: true, filePath: "C:\\logs\\comm-log.csv" },
    })),
    openTextFile: vi.fn(async (): Promise<Result<OpenTextFileResponse>> => ({
      ok: true,
      value: { content: '{"schemaVersion":4}' },
    })),
    // ---- 工作区文件仓储桥（主进程文件持久化增 recoveryInfo）----
    workspaceLoad: vi.fn(async (): Promise<Result<WorkspaceLoadResponse>> => ({
      ok: true,
      value: { content: '{"schemaVersion":4}', recoveryInfo: null },
    })),
    workspaceSave: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    workspaceClear: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    workspaceCreateBackup: vi.fn(async (): Promise<Result<null>> => ({
      ok: true,
      value: null,
    })),
    // ---- 插件存储桥（主进程 plugins.json 持久化）----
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
  };
  return {
    bridge,
    emit: (event) => {
      for (const listener of listeners) listener(event);
    },
    copyCalls,
    serialSelectCalls,
  };
}

/**
 * 构造 fake Web Serial：requestPort 返回带真实字节流的 fake port，
 * 写侧交给 ScriptedModbusRtuDevice 应答并推入读侧（WebSerialTransport 读循环消费）。
 */
export function createFakeWebSerial(device: ScriptedModbusRtuDevice): {
  serial: Serial;
  port: SerialPort;
  setCancelNext(): void;
} {
  let cancelNext = false;
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      const response = device.handleFrame(chunk);
      if (response !== null) controller?.enqueue(response);
    },
  });
  const port: SerialPort = {
    open: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    readable,
    writable,
    getInfo: () => ({ usbVendorId: 0x1234, usbProductId: 0x5678 }),
  };
  const serial: Serial = {
    getPorts: vi.fn(async (): Promise<SerialPort[]> => []),
    requestPort: vi.fn(async (): Promise<SerialPort> => {
      if (cancelNext) throw new DOMException("canceled", "NotFoundError");
      return port;
    }),
  };
  return {
    serial,
    port,
    setCancelNext: () => {
      cancelNext = true;
    },
  };
}

/**
 * 可控 fake Web Serial：requestPort 返回挂起 Promise，由测试显式 resolve/reject
 * （模拟主进程 select-serial-port callback 后 requestPort 才 settle）。
 */
export function createControllableFakeWebSerial(device: ScriptedModbusRtuDevice): {
  serial: Serial;
  port: SerialPort;
  resolveRequest(): void;
  rejectRequest(cause: unknown): void;
} {
  let resolvePort: ((p: SerialPort) => void) | null = null;
  let rejectPort: ((e: unknown) => void) | null = null;
  const readable = new ReadableStream<Uint8Array>({});
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      const response = device.handleFrame(chunk);
      if (response !== null) {
        // 无 controller 可推入（读侧无消费者），忽略即可。
        void response;
      }
    },
  });
  const port: SerialPort = {
    open: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    readable,
    writable,
    getInfo: () => ({ usbVendorId: 0x1234, usbProductId: 0x5678 }),
  };
  const serial: Serial = {
    getPorts: vi.fn(async (): Promise<SerialPort[]> => []),
    requestPort: vi.fn(
      (): Promise<SerialPort> =>
        new Promise<SerialPort>((resolve, reject) => {
          resolvePort = resolve;
          rejectPort = reject;
        }),
    ),
  };
  return {
    serial,
    port,
    resolveRequest: () => {
      resolvePort?.(port);
      resolvePort = null;
      rejectPort = null;
    },
    rejectRequest: (cause) => {
      rejectPort?.(cause);
      resolvePort = null;
      rejectPort = null;
    },
  };
}

export function makeRow(address: number, dataType: DataType = "unsigned") {
  const row = RegisterTableService.createRow();
  const addr = RegisterAddress.create(address);
  if (addr.ok) row.addressValue = addr.value;
  row.dataType = dataType;
  row.cellText = "";
  return row;
}
