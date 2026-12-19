import { vscode } from "../vscode-api";

export const VIEW_TYPE = "mamep2026.mainPanel";

// HostMessage v0 协议版本字面量（本测试包为 CJS/node10 解析，无法 import 共享包 TS 源码）。
const HOST_MESSAGE_PROTOCOL_VERSION = 0 as const;

export const RTU_ROUTE = { unitAddress: 1, protocol: "rtu" };

export const TCP_ROUTE = { unitAddress: 0, protocol: "tcp" };

export const BASIC_COIL_ROUTE = {
  unitAddress: 1,
  protocol: "modbus-basic-tables:coil",
};

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** HostMessage v0 request Envelope（debug:rpc 真实路径校验用）。 */
function hostRequest(
  kind: string,
  payload: Record<string, unknown> | null = {},
  messageId = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
): unknown {
  return {
    protocolVersion: HOST_MESSAGE_PROTOCOL_VERSION,
    type: "request",
    messageId,
    kind,
    payload,
  };
}

/** 经真实 HostMessage RPC 路径（debug:rpc → handleVscodeInvoke → 会话 → 串口）驱动 RTU。 */
export async function rpcEnvelope(
  kind: string,
  payload: Record<string, unknown> | null = {},
): Promise<{
  type: string;
  kind?: string;
  payload?: unknown;
}> {
  return (await vscode.commands.executeCommand(
    "mamep2026.debug:rpc",
    hostRequest(kind, payload),
  )) as {
    type: string;
    kind?: string;
    payload?: unknown;
  };
}

/** 会话通信统计（dev 探针 debug:get-state 的 sessionStats 字段）。 */
export async function sessionStats(): Promise<{
  requestFrames: number;
  responseFrames: number;
}> {
  const state = await rpcEnvelope("debug:get-state");
  const payload = state.payload as {
    sessionStats?: { requestFrames: number; responseFrames: number };
  };
  return payload.sessionStats ?? { requestFrames: 0, responseFrames: 0 };
}

/** RTU 连接配置（与 UI Connection Settings 默认一致）。 */
export function rtuProfile(): Record<string, unknown> {
  return {
    id: "e2e-conn",
    name: "RTU",
    protocol: "rtu",
    baudRate: 9600,
    dataBits: 8,
    stopBits: 1,
    parity: "none",
    flowControl: "off",
    requestTimeoutMs: 1000,
    retryCount: 1,
    recentPortHint: null,
  };
}

export function registerRow(
  addressValue: number | null,
  cellText: string,
  registerCount = 1,
  dataType = "hex",
): unknown {
  return {
    rowId: "e2e-row",
    order: 1,
    name: "e2e",
    comment: "",
    addressDraft: "",
    addressValue: addressValue === null ? null : { value: addressValue },
    dataType,
    pollingEnabled: false,
    cellText,
    registerCount,
    registerValues: null,
    createdAt: 0,
    updatedAt: 0,
  };
}
