import {
  validDevicePdu,
  type DeviceTransferRequest,
  type DeviceTransferReply,
} from "@mamep2026/domain";
import { devicePduFrame, devicePduParser } from "./device-pdu";
/**
 * 通信会话（docs/TECH_DESIGN.md §6.7、docs/AGENTS.md §10~§13）。
 * - 单连接单队列：所有请求经 RequestScheduler 串行执行；
 * - 超时从完整请求发送后开始；重试按 retryCount 语义（额外尝试次数）；
 * - RTU 响应按期望长度分帧；迟到响应被丢弃并记录；
 * - 请求紧接执行（不附加请求间隔删除 Rx Delay）。
 */
import {
  createMamepError,
  snapshotRequestRoute,
  DEFAULT_ADDRESS_LAYOUT,
  registerRangeFits,
  type MamepError,
  type AddressTransform,
  type RequestRoute,
  type Result,
  type RtuConnectionProfile,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";
import {
  decodeRtuResponse,
  encodeReadHoldingRegistersRequest,
  encodeTcpReadHoldingRegistersRequest,
  encodeTcpWriteMultipleRegistersRequest,
  encodeWriteMultipleRegistersRequest,
  FUNCTION_READ_HOLDING,
  FUNCTION_WRITE_MULTIPLE,
  MAX_READ_QUANTITY,
  MAX_WRITE_QUANTITY,
  type DecodedRtuResponse,
  type DecodedTcpResponse,
  type ExpectedResponse,
  type TcpExpectedResponse,
} from "@mamep2026/protocol-modbus";
import type {
  CodecDecodedResponse,
  CodecExpect,
  CodecReadRequest,
  CodecRegistry,
  CodecLease,
  CodecWriteEntry,
  CodecWriteRequest,
  FrameParser,
  ProtocolCodec,
} from "./codec";
import { getBasicTablesTcpCodec } from "./basic-tables-tcp-codec";
import { getBasicTablesRtuCodec } from "./basic-tables-codec";
import { TcpFrameParser } from "./tcp-frame-parser";
import {
  createCancellationToken,
  type CancellationToken,
} from "./cancellation";
import type { Clock } from "./clock";
import {
  broadcastReadNotAllowedError,
  DEFAULT_BROADCAST_SETTLE_MS,
  isRtuBroadcast,
} from "./broadcast";
import {
  ConnectionStateMachine,
  type ConnectionState,
} from "./connection-state-machine";
import type { CommunicationLogEvent, RequestSource } from "./log-event";
import { RequestScheduler, type RequestPriority } from "./request-scheduler";
import type { TransportPort } from "./transport-port";

/**
 * 写入结果（docs/TECH_DESIGN.md §15.3、docs/AGENTS.md §18.2）。
 * 写后回读：写入与回读为相关但独立的两阶段；
 * 回读失败不得把已成功的写入显示为写入失败（verify-failed 仍属写入成功）。
 * 多寄存器：verify 结果携带 readValues/expectedValues 数组
 * （单寄存器写入为长度 1 的数组）。
 */
export type WriteOutcome =
  | { kind: "write-succeeded-no-verify" }
  | { kind: "write-succeeded-verify-matched"; readValues: number[] }
  | {
      kind: "write-succeeded-verify-mismatched";
      expectedValues: number[];
      readValues: number[];
    }
  | {
      kind: "write-succeeded-verify-failed";
      errorCode: string;
      userMessageKey: string;
    }
  | { kind: "cancelled-before-verify" };

/** 读请求元数据（多寄存器 quantity 由 readRegisters 单独传入）。 */
export interface ReadRegistersMeta {
  /** Recheck host authorization before each physical send, including retries. */
  beforeSend?: (() => Result<void>) | undefined;
  source: RequestSource;
  userAddress?: number;
  priority?: RequestPriority;
  group?: string;
  cancelToken?: CancellationToken;
  /** 发起插件 id（source="plugin" 时必填，流入通信日志）。 */
  pluginId?: string | null;
  /** 请求创建时的路由快照；缺省时在本方法入队前快照当前会话地址。 */
  route?: RequestRoute;
}

/** Identity captured before a read enters the scheduler. */
export interface ReadRequestContext {
  readonly requestId: string;
  readonly connectionId: string;
  readonly sheetId: string;
  readonly rowId: string;
  readonly route: Readonly<RequestRoute>;
  readonly address: number;
  readonly quantity: number;
}

/** 写请求元数据（多寄存器 values 由 writeRegisters 传入）。 */
export interface WriteRegistersMeta {
  /** Preserve bits outside this mask by reading inside the same scheduler task. */
  wordMask?: number;
  /** Recheck host authorization before each physical send, including retries. */
  beforeSend?: (() => Result<void>) | undefined;
  cancelToken?: CancellationToken;
  source: RequestSource;
  userAddress?: number;
  /** 插件写请求可指定 plugin-background；缺省保持 manual-write。 */
  priority?: RequestPriority;
  /** 发起插件 id（source="plugin" 时必填，流入通信日志）。 */
  pluginId?: string | null;
  /** 请求创建时的路由快照；缺省时在本方法入队前快照当前会话地址。 */
  route?: RequestRoute;
}

interface ExchangeMeta {
  /** Raw device exchanges use a host parser that can consume and discard late frames. */
  codecIsCurrent?: (() => boolean) | undefined;
  attempts?: number;
  /** Protocol used to encode this request. */
  protocol?: string;
  beforeSend?: (() => Result<void>) | undefined;
  source: RequestSource;
  unitAddress: number;
  userAddress: number | null;
  sentAddress: number | null;
  /** Core Modbus function code; plugin codecs leave it null. */
  functionCode: number | null;
  quantity: number;
  pluginId: string | null;
}

type ResolvedRequestRoute = Readonly<RequestRoute> & {
  readonly lease?: CodecLease;
  readonly codecIsCurrent: () => boolean;
};

/** 会话协议：rtu（默认）/ tcp（TCP 接线）。 */
export type SessionProtocol = "rtu" | "tcp";

/** 内置 RTU 与 TCP 解码结果的公共形态（kind 判别兼容）。 */
type DecodedResponse = DecodedRtuResponse | DecodedTcpResponse;

/** 全部解码结果（内置 + codec）：判别名互斥，可安全判别。 */
type AnyDecodedResponse = DecodedResponse | CodecDecodedResponse;

/** 会话内部统一的分帧解析器形态：内置 Rtu/TcpFrameParser 与 codec FrameParser 均可赋值。 */
interface SessionFrameParser {
  push(
    chunk: Uint8Array,
  ):
    | { done: false }
    | { done: true; outcome: Result<AnyDecodedResponse>; frame: Uint8Array };
}

/** 单次交换尝试：内置路径（内置 expect，无 parser）或 codec 路径（CodecExpect + codec parser）。 */
type SessionAttempt =
  | {
      frame: Uint8Array;
      expect: ExpectedResponse | TcpExpectedResponse;
      parser?: undefined;
    }
  | { frame: Uint8Array; expect: CodecExpect; parser: FrameParser };

/** 内置路径分帧解析器：RTU 期望响应含 slaveAddress；TCP 含 transactionId/unitId（无歧义判别）。 */
function builtinParserFor(
  expect: ExpectedResponse | TcpExpectedResponse,
): SessionFrameParser {
  return "slaveAddress" in expect
    ? new RtuFrameParser(expect)
    : new TcpFrameParser(expect);
}

interface PendingExchange {
  cancelToken: CancellationToken;
  /** 取消当前等待并失败返回（disconnect / 资源释放用）。 */
  cancel: (reason: string) => void;
  /** 写入完成后开始超时计时（超时从完整请求实际发送后开始）。 */
  startTimeout: () => void;
  promise: Promise<Result<{ result: AnyDecodedResponse; frame: Uint8Array }>>;
}

function cancelledError(reason: string): MamepError {
  return createMamepError({
    code: "CANCELLED",
    category: "cancellation",
    severity: "info",
    retryable: false,
    userMessageKey: "errors.cancelled",
    technicalMessage: reason,
  });
}

function notConnectedError(): MamepError {
  return createMamepError({
    code: "CONNECTION_NOT_CONNECTED",
    category: "connection",
    severity: "warning",
    retryable: false,
    userMessageKey: "errors.notConnected",
    technicalMessage: "session is not connected",
  });
}

/** 未知 codecId：构造期报错，不静默回退。 */
function codecNotFoundError(codecId: string): MamepError {
  return createMamepError({
    code: "CODEC_NOT_FOUND",
    category: "capability",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: `codec not found for protocol: ${codecId}`,
  });
}

/** 非连续读写需要 codec 协议（内置 rtu/tcp 不支持）。 */
function codecRequiredError(): MamepError {
  return createMamepError({
    code: "CODEC_REQUIRED",
    category: "capability",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: "codec protocol required for this operation",
  });
}

function timeoutError(timeoutMs: number): MamepError {
  return createMamepError({
    code: "REQUEST_TIMEOUT",
    category: "timeout",
    severity: "error",
    retryable: true,
    userMessageKey: "errors.requestTimeout",
    technicalMessage: `no response within ${timeoutMs}ms`,
  });
}

/** quantity 越界守卫：读 ≤125、写 ≤123，由会话层统一校验。 */
function quantityOutOfRangeError(
  operation: "read" | "write",
  quantity: number,
): MamepError {
  return createMamepError({
    code: "QUANTITY_OUT_OF_RANGE",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage: `invalid ${operation} quantity: ${quantity}`,
  });
}

function requestRouteInvalidError(unitAddress: number): MamepError {
  return createMamepError({
    code: "REQUEST_ROUTE_INVALID",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.requestRouteInvalid",
    technicalMessage: `invalid unit address in request route: ${unitAddress}`,
  });
}

function requestRouteProtocolMismatchError(
  requestProtocol: string,
  sessionProtocol: string,
): MamepError {
  return createMamepError({
    code: "REQUEST_ROUTE_PROTOCOL_MISMATCH",
    category: "capability",
    severity: "warning",
    retryable: false,
    userMessageKey: "errors.requestRouteProtocolMismatch",
    technicalMessage: `request protocol ${requestProtocol} does not match session protocol ${sessionProtocol}`,
  });
}

function modbusExceptionError(exceptionCode: number): MamepError {
  return createMamepError({
    code: `MODBUS_EXCEPTION_${exceptionCode.toString(16).toUpperCase().padStart(2, "0")}`,
    category: "modbus-exception",
    severity: "warning",
    retryable: false,
    userMessageKey: "errors.modbusException",
    technicalMessage: `modbus exception code ${exceptionCode}`,
  });
}

function unexpectedResponseKindError(
  operation: string,
  decoded: unknown,
): MamepError {
  return createMamepError({
    code: "UNEXPECTED_RESPONSE_KIND",
    category: "protocol",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.unexpectedResponse",
    technicalMessage: `unexpected response kind for ${operation}: ${String(decoded)}`,
  });
}

type ParseOutcome =
  | { done: false }
  | { done: true; outcome: Result<DecodedRtuResponse>; frame: Uint8Array };

/** RTU 帧解析器：按期望长度分帧，从噪声中同步，CRC 失败丢弃首字节继续。 */
class RtuFrameParser {
  private buffer: number[] = [];
  private readonly expect: ExpectedResponse;

  constructor(expect: ExpectedResponse) {
    this.expect = expect;
  }

  push(chunk: Uint8Array): ParseOutcome {
    for (const byte of chunk) this.buffer.push(byte);
    return this.tryParse();
  }

  private tryParse(): ParseOutcome {
    while (true) {
      const slaveIdx = this.buffer.indexOf(this.expect.slaveAddress);
      if (slaveIdx === -1) {
        this.buffer = [];
        return { done: false };
      }
      if (slaveIdx > 0) {
        this.buffer = this.buffer.slice(slaveIdx);
      }
      if (this.buffer.length < 2) return { done: false };

      const expectedFunction =
        this.expect.kind === "read-holding"
          ? FUNCTION_READ_HOLDING
          : FUNCTION_WRITE_MULTIPLE;
      const functionByte = this.buffer[1] ?? -1;

      let frameLength: number;
      if (functionByte === expectedFunction) {
        frameLength =
          this.expect.kind === "read-holding"
            ? 3 + this.expect.quantity * 2 + 2
            : 8;
      } else if (functionByte === (expectedFunction | 0x80)) {
        frameLength = 5;
      } else {
        // 噪声字节：丢弃后重新同步。
        this.buffer.shift();
        continue;
      }

      if (this.buffer.length < frameLength) return { done: false };
      const frame = Uint8Array.from(this.buffer.slice(0, frameLength));
      const result = decodeRtuResponse(frame, this.expect);
      if (result.ok) {
        this.buffer = this.buffer.slice(frameLength);
        return { done: true, outcome: result, frame };
      }
      if (result.error.code === "RTU_CRC_MISMATCH") {
        // CRC 损坏：丢弃首字节继续尝试同步，最终由超时兜底。
        this.buffer.shift();
        continue;
      }
      this.buffer = this.buffer.slice(frameLength);
      return { done: true, outcome: result, frame };
    }
  }
}

export interface SessionOptions {
  transport: TransportPort;
  clock: Clock;
  /** 连接配置快照；超时、重试、Rx Delay 的修改对后续请求生效。 */
  config: RtuConnectionProfile | TcpConnectionProfile;
  /** 协议：rtu（默认）/ tcp / 注册表 codecId（插件）。 */
  protocol?: SessionProtocol | string;
  /** Pins an explicit codec session or resolves per-request codecs on a shared transport. */
  codecRegistry?: CodecRegistry;
  /** Resolve TCP table transforms in the process that owns the transport. */
  resolveAddressTransform?: (id: string) => AddressTransform | null;
  /** 初始从站地址（RTU，默认 1）；连接后可经 setSlaveAddress 动态更新。 */
  slaveAddress?: number;
  /** TCP Unit ID（MBAP 单元标识，默认 0）：连接时由 profile 确定，连接后可经 setUnitId 动态更新。 */
  unitId?: number;
  onLog?: (event: CommunicationLogEvent) => void;
  onStateChange?: (state: ConnectionState) => void;
  fairnessThresholdMs?: number;
  /** RTU 广播写入发送后的静默等待（ms），缺省 DEFAULT_BROADCAST_SETTLE_MS。 */
  broadcastSettleMs?: number;
}

// Separate host runtimes must not produce the same connection or request IDs.
const connectionIdPrefix = Math.random().toString(36).slice(2);
let nextConnectionId = 0;

export class CommunicationSession {
  private connectionId = `connection-${connectionIdPrefix}-${++nextConnectionId}`;
  private nextReadRequestId = 0;

  /** Submit a read and retain the identity and route used by that request. */
  createReadRequest(
    address: number,
    quantity: number,
    meta: ReadRegistersMeta,
    identity: { sheetId: string; rowId: string },
  ): { context: ReadRequestContext; result: Promise<Result<number[]>> } {
    const route = snapshotRequestRoute(meta.route ?? this.getCurrentRoute());
    const context = Object.freeze({
      requestId: `${this.connectionId}-read-${++this.nextReadRequestId}`,
      connectionId: this.connectionId,
      sheetId: identity.sheetId,
      rowId: identity.rowId,
      route,
      address,
      quantity,
    });
    return {
      context,
      result: this.readRegisters(address, quantity, { ...meta, route }),
    };
  }
  readonly stateMachine = new ConnectionStateMachine();
  private readonly options: SessionOptions;
  private readonly scheduler: RequestScheduler;
  private pendingExchange: PendingExchange | null = null;
  /** 会话协议：rtu / tcp / codecId。 */
  private readonly protocol: string;
  /** 自定义协议 codec（protocol 为 codecId 时非空；内置 rtu/tcp 为 null，走内置路径）。 */
  private readonly codec: ProtocolCodec | null;
  private readonly codecPluginId: string | null;
  /** Captured registration identity; a replacement requires a new session. */
  private readonly isCodecCurrent: () => boolean;
  /** TCP Unit ID（MBAP 单元标识，默认 0）：连接后可经 setUnitId 动态更新。 */
  private unitId: number;
  /** 当前从站地址（RTU）：连接后可动态更新（每表独立设置）。 */
  private slaveAddress: number;
  /** TCP Transaction ID 计数器：16 位递增回绕，连接时重置（§8.7）。 */
  private nextTransactionId = 0;

  constructor(options: SessionOptions) {
    this.options = options;
    this.protocol = options.protocol ?? "rtu";
    // 通用注册表）：内置 rtu/tcp 走既有内置路径（双轨零回归）；
    // codecId 从注册表解析，未知即构造期报错（不静默回退）。
    if (this.protocol !== "rtu" && this.protocol !== "tcp") {
      const lease = options.codecRegistry?.capture(this.protocol);
      if (!lease) {
        throw codecNotFoundError(this.protocol);
      }
      if (
        options.config.protocol === "tcp" &&
        lease.codec.transport !== "tcp"
      ) {
        throw requestRouteProtocolMismatchError(this.protocol, "tcp");
      }
      if (
        options.config.protocol === "rtu" &&
        lease.codec.transport === "tcp"
      ) {
        throw requestRouteProtocolMismatchError(this.protocol, "rtu");
      }
      this.codecPluginId = lease.pluginId;
      this.codec = lease.codec;
      this.isCodecCurrent = lease.isCurrent;
    } else {
      this.codec = null;
      this.codecPluginId = null;
      this.isCodecCurrent = () => true;
    }
    this.unitId = options.unitId ?? 0;
    this.slaveAddress = options.slaveAddress ?? 1;
    this.scheduler = new RequestScheduler(options.clock, {
      fairnessThresholdMs: options.fairnessThresholdMs ?? 2000,
    });
    this.stateMachine.subscribe((state) => this.options.onStateChange?.(state));
    options.transport.onData((chunk) => {
      if (this.pendingExchange === null) {
        // 迟到响应：丢弃并记录。
        this.emitLog({
          timestamp: this.options.clock.now(),
          direction: "response",
          bytes: chunk,
          protocol: this.protocol,
          slaveAddress: null,
          functionCode: null,
          userAddress: null,
          sentAddress: null,
          quantity: null,
          attempt: 0,
          status: "discarded",
          errorCode: "LATE_RESPONSE_DISCARDED",
          exceptionCode: null,
          source: "connection-control",
          pluginId: null,
          durationMs: null,
        });
      }
    });
    // 设备拔出 / 传输错误：外部事件（docs/AGENTS.md §11.4），转为 interrupted/failed。
    options.transport.onClose(() => this.handleTransportClosed());
    options.transport.onError((error) => this.handleTransportError(error));
  }

  private handleTransportClosed(): void {
    const state = this.stateMachine.getState();
    if (state === "connected") {
      this.pendingExchange?.cancel("transport-closed");
      this.pendingExchange = null;
      this.enterInterrupted();
    } else if (state === "connecting") {
      this.enterFailed();
    }
    // 正常 disconnect 路径：状态已是 disconnecting，忽略避免误转 interrupted。
  }

  private handleTransportError(error: MamepError): void {
    const state = this.stateMachine.getState();
    if (state === "connected") {
      this.pendingExchange?.cancel("transport-error");
      this.pendingExchange = null;
      this.enterInterrupted();
    } else if (state === "connecting") {
      this.enterFailed();
    }
    this.emitLog({
      timestamp: this.options.clock.now(),
      direction: "response",
      bytes: new Uint8Array(0),
      protocol: this.protocol,
      slaveAddress: this.logUnitAddress(),
      functionCode: null,
      userAddress: null,
      sentAddress: null,
      quantity: null,
      attempt: 0,
      status: "failure",
      errorCode: error.code,
      exceptionCode: null,
      source: "connection-control",
      pluginId: null,
      durationMs: null,
    });
  }

  private enterInterrupted(): void {
    if (!this.stateMachine.transition("interrupted").ok) {
      this.stateMachine.forceState("interrupted");
    }
    this.releaseDeviceTransfer();
  }

  private enterFailed(): void {
    if (!this.stateMachine.transition("failed").ok) {
      this.stateMachine.forceState("failed");
    }
    this.releaseDeviceTransfer();
  }

  getState(): ConnectionState {
    return this.stateMachine.getState();
  }

  /**
   * 动态更新当前从站地址（RTU）：对后续所有请求（读/写/轮询/追踪）生效。
   * TCP 的 Unit ID 由 setUnitId 更新，两者互不影响。
   */
  setSlaveAddress(slave: number): void {
    this.slaveAddress = slave;
  }

  /**
   * 动态更新当前 TCP Unit ID（MBAP 单元标识）：对后续所有请求（读/写/轮询/追踪）生效
   * （打通已知限制）。RTU 从站地址由 setSlaveAddress 更新，两者互不影响。
   */
  setUnitId(unitId: number): void {
    this.unitId = unitId;
  }

  /** 当前会话协议（rtu / tcp / codecId）：供应用层筛选兼容轮询与 Trace 路由。 */
  getProtocol(): string {
    return this.protocol;
  }

  private captureRouteCodec(protocol: string): CodecLease | undefined {
    const transport = this.options.config.protocol;
    if (
      this.protocol !== transport ||
      protocol === "rtu" ||
      protocol === "tcp" ||
      this.supportsFixedProtocol(protocol)
    )
      return undefined;
    const lease = this.options.codecRegistry?.capture(protocol);
    if (!lease || (lease.codec.transport ?? "rtu") !== transport) return undefined;
    return lease;
  }

  /** Accept compatible routes on one connection and scheduler. */
  addressLayoutForRoute(route?: RequestRoute) {
    const resolved = this.resolveRequestRoute(route);
    return resolved.ok ? this.requestCodec(resolved.value)?.addressLayout : undefined;
  }

  supportsProtocol(protocol: string): boolean {
    return (
      this.supportsFixedProtocol(protocol) ||
      this.captureRouteCodec(protocol) !== undefined
    );
  }

  private supportsFixedProtocol(protocol: string): boolean {
    return (
      protocol === this.protocol ||
      (this.options.config.protocol === "rtu" &&
        (this.protocol === "rtu" ||
          getBasicTablesRtuCodec(this.protocol) !== undefined) &&
        (protocol === "rtu" ||
          getBasicTablesRtuCodec(protocol) !== undefined)) ||
      (this.protocol === "tcp" &&
        getBasicTablesTcpCodec(protocol) !== undefined)
    );
  }

  /** Select the codec from the captured route; plugin sessions keep their leased codec. */
  private requestCodec(route: ResolvedRequestRoute): ProtocolCodec | null {
    if (route.lease) return route.lease.codec;
    if (
      this.options.config.protocol === "rtu" &&
      (this.protocol === "rtu" ||
        getBasicTablesRtuCodec(this.protocol) !== undefined)
    ) {
      return getBasicTablesRtuCodec(route.protocol) ?? null;
    }
    return this.codec;
  }

  /** 当前兼容上下文快照：仅用于无显式路由的插件/旧调用在创建时取一次。 */
  getCurrentRoute(): RequestRoute {
    return {
      unitAddress: this.logUnitAddress(),
      protocol: this.protocol,
    };
  }

  /**
   * 在请求创建/入队边界固化路由。未显式提供路由的兼容调用也只在这里读取一次
   * 可变会话地址，之后排队、重试和日志均使用返回的只读快照。
   */
  private resolveRequestRoute(
    route: RequestRoute | undefined,
  ): Result<ResolvedRequestRoute> {
    const unitAddress = route?.unitAddress ?? this.logUnitAddress();
    if (
      !Number.isInteger(unitAddress) ||
      unitAddress < 0 ||
      unitAddress > 255
    ) {
      return fail(requestRouteInvalidError(unitAddress));
    }
    const protocol = route?.protocol ?? this.protocol;
    const lease = this.captureRouteCodec(protocol);
    if (!lease && !this.supportsFixedProtocol(protocol)) {
      return fail(requestRouteProtocolMismatchError(protocol, this.protocol));
    }
    const snapshot = snapshotRequestRoute({
      unitAddress,
      protocol,
      ...(route?.addressTransform !== undefined
        ? { addressTransform: route.addressTransform }
        : {}),
    });
    return ok({
      ...snapshot,
      ...(lease ? { lease } : {}),
      codecIsCurrent: lease?.isCurrent ?? this.isCodecCurrent,
    });
  }

  getConfig(): RtuConnectionProfile | TcpConnectionProfile {
    return this.options.config;
  }

  /** Bind delayed write verification to the same codec and transform as the write. */
  captureRequestGuard(route: RequestRoute): () => Result<void> {
    const config = route.addressTransform;
    const codec = this.captureRouteCodec(route.protocol);
    const isCurrent = codec?.isCurrent ?? this.isCodecCurrent;
    const checkCodec = () =>
      isCurrent() ? ok(undefined) : fail(cancelledError("codec-revoked"));
    if (!config?.enabled) return checkCodec;
    const transform = this.options.resolveAddressTransform?.(
      config.transformId,
    );
    return () =>
      transform != null &&
      this.options.resolveAddressTransform?.(config.transformId) === transform
        ? checkCodec()
        : fail(cancelledError("address-transform-revoked"));
  }

  async connect(): Promise<Result<void>> {
    if (this.stateMachine.getState() === "connected") return ok(undefined);
    this.connectionId = `connection-${connectionIdPrefix}-${++nextConnectionId}`;
    if (!this.stateMachine.transition("connecting").ok) {
      this.stateMachine.forceState("connecting");
    }
    // TCP Transaction ID 连接重建后重置/重新初始化（§8.7）。
    this.nextTransactionId = 0;
    const openResult = await this.options.transport.open();
    if (!openResult.ok) {
      if (!this.stateMachine.transition("failed").ok)
        this.stateMachine.forceState("failed");
      return openResult;
    }
    if (!this.stateMachine.transition("connected").ok) {
      this.stateMachine.forceState("connected");
    }
    return ok(undefined);
  }

  async disconnect(): Promise<Result<void>> {
    if (this.stateMachine.getState() === "disconnected") {
      this.releaseDeviceTransfer();
      return ok(undefined);
    }
    if (!this.stateMachine.transition("disconnecting").ok) {
      this.stateMachine.forceState("disconnecting");
    }
    this.releaseDeviceTransfer();

    // 资源释放顺序（docs/AGENTS.md §11.5）：取消排队任务 -> 结束当前等待 -> 关闭传输。
    this.scheduler.cancelAll();
    if (this.pendingExchange !== null) {
      this.pendingExchange.cancel("disconnected");
      this.pendingExchange = null;
    }

    const closeResult = await this.options.transport.close();
    this.stateMachine.forceState("disconnected");
    return closeResult;
  }

  private deviceTransfer: {
    authorize: () => Result<void>;
    pluginId: string;
    token: string;
    unit: number;
    busy: boolean;
    timer: { cancel(): void };
    deadline: number;
  } | null = null;
  private transferSequence = 0;
  private readonly transferListeners = new Set<(active: boolean) => void>();

  /** Observe bus ownership without exposing the transport. */
  onDeviceTransfer(listener: (active: boolean) => void): () => void {
    this.transferListeners.add(listener);
    return () => this.transferListeners.delete(listener);
  }

  /** Settle queued work whose codec or transform has been revoked. */
  reconcilePluginContributions(): void {
    this.scheduler.removeCancelled();
    this.revalidateDeviceTransfer();
  }

  revalidateDeviceTransfer(): void {
    if (this.deviceTransfer && !this.deviceTransfer.authorize().ok)
      this.releaseDeviceTransfer(this.deviceTransfer.pluginId);
  }

  /** Release queue ownership on cancellation, disconnect, revocation or idle expiry. */
  releaseDeviceTransfer(pluginId?: string): void {
    const current = this.deviceTransfer;
    if (
      current === null ||
      (pluginId !== undefined && current.pluginId !== pluginId)
    )
      return;
    current.timer.cancel();
    this.deviceTransfer = null;
    this.scheduler.release(current.token);
    for (const listener of this.transferListeners) listener(false);
  }

  /** Execute bounded user-driven steps. Tokens cannot cross a connection or plugin owner. */
  async deviceRequest(
    request: DeviceTransferRequest,
    authorize: () => Result<void>,
  ): Promise<Result<DeviceTransferReply>> {
    this.revalidateDeviceTransfer();
    const allowed = authorize();
    if (!allowed.ok) {
      this.releaseDeviceTransfer(request.pluginId);
      return allowed;
    }
    if (this.getState() !== "connected") return fail(notConnectedError());
    if (request.action === "open") {
      if (this.deviceTransfer !== null)
        return fail(cancelledError("Device is already reserved."));
      const token = `${Date.now()}-${++this.transferSequence}-${Math.random().toString(36).slice(2)}`;
      if (!this.scheduler.reserve(token))
        return fail(cancelledError("Device is busy."));
      this.deviceTransfer = {
        authorize,
        pluginId: request.pluginId,
        token,
        unit: request.unitAddress,
        busy: false,
        deadline: this.options.clock.now() + 15 * 60_000,
        timer: this.options.clock.schedule(
          () => this.releaseDeviceTransfer(request.pluginId),
          30_000,
        ),
      };
      for (const listener of this.transferListeners) listener(true);
      return ok({ token });
    }
    const current = this.deviceTransfer;
    if (
      current === null ||
      current.pluginId !== request.pluginId ||
      current.token !== request.token
    )
      return fail(cancelledError("Transfer token is no longer valid."));
    if (request.action === "close") {
      this.releaseDeviceTransfer(request.pluginId);
      return ok({});
    }
    if (current.busy || this.options.clock.now() >= current.deadline)
      return fail(cancelledError("Transfer is busy or expired."));
    const parsed = { data: request.request };
    if (!validDevicePdu(request.request))
      return fail(cancelledError("Invalid PDU request."));
    current.busy = true;
    current.timer.cancel();
    current.timer = this.options.clock.schedule(
      () => this.releaseDeviceTransfer(request.pluginId),
      30_000,
    );
    const tcp = this.protocol === "tcp" || this.codec?.transport === "tcp";
    const transaction = this.allocateTransactionId();
    try {
      const result = await this.scheduler.enqueue(
        () =>
          this.executeExchange<CodecDecodedResponse>(
            () => ({
              frame: devicePduFrame(
                parsed.data,
                current.unit,
                tcp,
                transaction,
              ),
              expect: {
                protocolId: tcp ? "tcp" : "rtu",
                kind: "read",
                request: { slaveAddress: current.unit, addresses: [] },
              },
              parser: devicePduParser(
                parsed.data,
                current.unit,
                tcp,
                transaction,
              ),
            }),
            {
              attempts: 1,
              codecIsCurrent: () => true,
              source: "plugin",
              pluginId: request.pluginId,
              protocol: tcp ? "tcp" : "rtu",
              unitAddress: current.unit,
              functionCode: parsed.data.pdu[0] ?? 0,
              quantity: parsed.data.pdu.length,
              userAddress: null,
              sentAddress: null,
              beforeSend: () =>
                this.deviceTransfer !== current || !current.authorize().ok
                  ? fail(cancelledError("Transfer was released."))
                  : authorize(),
            },
          ),
        { priority: "plugin-background", group: current.token },
      );
      if (this.deviceTransfer !== current || !current.authorize().ok)
        return fail(cancelledError("Transfer was released."));
      if (!result.ok) return result;
      if (result.value.kind === "exception")
        return fail(modbusExceptionError(result.value.exceptionCode));
      return result.value.kind === "read"
        ? ok({ pdu: result.value.values })
        : fail(cancelledError("Unexpected response."));
    } finally {
      current.busy = false;
    }
  }

  /** Settle cancelled queued requests without cancelling another caller's work. */
  cancelPendingRequests(): void {
    this.scheduler.removeCancelled();
  }

  readRegister(
    sentAddress: number,
    meta: ReadRegistersMeta,
  ): Promise<Result<number>> {
    return this.readRegisters(sentAddress, 1, meta).then((result) =>
      this.codecResult(result.ok ? ok(result.value[0] ?? 0) : result),
    );
  }

  /** 多寄存器读取：一次 FC03 读 quantity 个连续寄存器。codec 路径映射为连续地址列表。 */
  readRegisters(
    sentAddress: number,
    quantity: number,
    meta: ReadRegistersMeta,
  ): Promise<Result<number[]>> {
    if (!this.isCodecCurrent()) {
      return Promise.resolve(fail(cancelledError("codec-revoked")));
    }
    if (this.stateMachine.getState() !== "connected") {
      return Promise.resolve(fail(notConnectedError()));
    }
    const route = this.resolveRequestRoute(meta.route);
    if (!route.ok) return Promise.resolve(route);
    const codec = this.requestCodec(route.value);
    if (isRtuBroadcast(this.options.config.protocol, route.value.unitAddress)) {
      return Promise.resolve(fail(broadcastReadNotAllowedError()));
    }
    const basicCodec =
      this.protocol === "tcp"
        ? getBasicTablesTcpCodec(route.value.protocol)
        : undefined;
    if (basicCodec !== undefined) {
      const valid = basicCodec.validateRead(sentAddress, quantity);
      if (!valid.ok) return Promise.resolve(valid);
    } else if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > (codec?.maxRead ?? MAX_READ_QUANTITY)
    ) {
      return Promise.resolve(fail(quantityOutOfRangeError("read", quantity)));
    }
    const prepared = this.prepareAddresses(
      this.requestAddresses(sentAddress, quantity, route.value),
      meta,
      route.value,
    );
    if (!prepared.ok) return Promise.resolve(prepared);
    const request = prepared.value;
    const run =
      codec !== null
        ? () =>
            this.executeCodecRead(request.addresses, request.meta, route.value)
        : () =>
            this.executeRead(
              request.addresses[0] ?? sentAddress,
              quantity,
              request.meta,
              route.value,
            );
    return this.scheduler
      .enqueue(run, {
        priority: meta.priority ?? "manual-read",
        group: meta.group,
        isCurrent: () => route.value.codecIsCurrent() && request.isCurrent(),
        cancelToken: meta.cancelToken,
      })
      .then((result) =>
        request.isCurrent()
          ? this.codecResult(result, route.value)
          : fail(cancelledError("address-transform-revoked")),
      );
  }

  /**
   * codec 路径：按寄存器编号列表非连续读取。内置 rtu/tcp 不支持，返回能力错误。
   * 一次请求可读任意不连续寄存器（如安川 MEMOBUS 67/010D，≤120）。
   */
  readRegistersAt(
    addresses: number[],
    meta: ReadRegistersMeta,
  ): Promise<Result<number[]>> {
    if (!this.isCodecCurrent()) {
      return Promise.resolve(fail(cancelledError("codec-revoked")));
    }
    const route = this.resolveRequestRoute(meta.route);
    if (!route.ok) return Promise.resolve(route);
    const codec = this.requestCodec(route.value);
    if (codec === null) {
      return Promise.resolve(fail(codecRequiredError()));
    }
    if (this.stateMachine.getState() !== "connected") {
      return Promise.resolve(fail(notConnectedError()));
    }
    const maxRead = codec.maxRead ?? MAX_READ_QUANTITY;
    if (addresses.length < 1 || addresses.length > maxRead) {
      return Promise.resolve(
        fail(quantityOutOfRangeError("read", addresses.length)),
      );
    }
    const prepared = this.prepareAddresses(addresses, meta, route.value);
    if (!prepared.ok) return Promise.resolve(prepared);
    const request = prepared.value;
    if (isRtuBroadcast(this.options.config.protocol, route.value.unitAddress)) {
      return Promise.resolve(fail(broadcastReadNotAllowedError()));
    }
    return this.scheduler
      .enqueue(
        () =>
          this.executeCodecRead(request.addresses, request.meta, route.value),
        {
          priority: meta.priority ?? "manual-read",
          group: meta.group,
          isCurrent: () => route.value.codecIsCurrent() && request.isCurrent(),
          cancelToken: meta.cancelToken,
        },
      )
      .then((result) =>
        request.isCurrent()
          ? this.codecResult(result, route.value)
          : fail(cancelledError("address-transform-revoked")),
      );
  }

  writeRegister(
    sentAddress: number,
    rawValue: number,
    meta: WriteRegistersMeta,
  ): Promise<Result<WriteOutcome>> {
    return this.writeRegisters(sentAddress, [rawValue], meta);
  }

  /** 多寄存器写入：一次 FC0x10 写 values.length 个连续寄存器。codec 路径映射为连续条目。 */
  writeRegisters(
    sentAddress: number,
    values: number[],
    meta: WriteRegistersMeta,
  ): Promise<Result<WriteOutcome>> {
    if (!this.isCodecCurrent()) {
      return Promise.resolve(fail(cancelledError("codec-revoked")));
    }
    if (this.stateMachine.getState() !== "connected") {
      return Promise.resolve(fail(notConnectedError()));
    }
    const route = this.resolveRequestRoute(meta.route);
    if (!route.ok) return Promise.resolve(route);
    const codec = this.requestCodec(route.value);
    const basicCodec =
      this.protocol === "tcp"
        ? getBasicTablesTcpCodec(route.value.protocol)
        : undefined;
    if (basicCodec !== undefined) {
      const valid = basicCodec.validateWrite(sentAddress, values);
      if (!valid.ok) return Promise.resolve(valid);
    } else if (
      values.length < 1 ||
      values.length > (codec?.maxWrite ?? MAX_WRITE_QUANTITY)
    ) {
      return Promise.resolve(
        fail(quantityOutOfRangeError("write", values.length)),
      );
    }
    const prepared = this.prepareAddresses(
      this.requestAddresses(sentAddress, values.length, route.value),
      meta,
      route.value,
    );
    if (!prepared.ok) return Promise.resolve(prepared);
    const request = prepared.value;
    const writeValues = [...values];
    const mask = meta.wordMask;
    const connectionId = this.connectionId;
    if (mask !== undefined) {
      if (isRtuBroadcast(this.options.config.protocol, route.value.unitAddress))
        return Promise.resolve(fail(broadcastReadNotAllowedError()));
      if (!codec || values.length !== 1 || (mask !== 0xff00 && mask !== 0x00ff))
        return Promise.resolve(fail(quantityOutOfRangeError("write", values.length)));
    }
    if (isRtuBroadcast(this.options.config.protocol, route.value.unitAddress)) {
      const broadcastEntries = writeValues.map((value, index) => ({
        address: request.addresses[index] ?? sentAddress,
        value,
      }));
      return this.enqueueBroadcastWrite(
        codec !== null
          ? () =>
              this.buildCodecWriteAttempt(codec, broadcastEntries, route.value)
                .frame
          : () =>
              this.buildWriteAttempt(
                request.addresses[0] ?? sentAddress,
                writeValues,
                route.value,
              ).frame,
        {
          source: request.meta.source,
          protocol: route.value.protocol,
          unitAddress: route.value.unitAddress,
          userAddress: request.meta.userAddress ?? null,
          sentAddress: request.addresses[0] ?? sentAddress,
          functionCode:
            getBasicTablesRtuCodec(route.value.protocol)?.writeFunction ??
            (codec === null ? FUNCTION_WRITE_MULTIPLE : null),
          quantity: writeValues.length,
          pluginId: request.meta.pluginId ?? route.value.lease?.pluginId ?? this.codecPluginId,
          codecIsCurrent: route.value.codecIsCurrent,
          beforeSend: request.meta.beforeSend,
        },
        meta,
        request.isCurrent,
      ).then((result) =>
        request.isCurrent()
          ? this.codecResult(result, route.value)
          : fail(cancelledError("address-transform-revoked")),
      );
    }
    const run =
      codec !== null
        ? async () => {
            let writeMeta = request.meta;
            if (mask !== undefined) {
              writeMeta = {
                ...request.meta,
                beforeSend: () => this.connectionId !== connectionId || meta.cancelToken?.cancelled
                  ? fail(cancelledError("partial-write-cancelled"))
                  : request.meta.beforeSend?.() ?? ok(undefined),
              };
              const current = await this.executeCodecRead(request.addresses, writeMeta, route.value);
              if (!current.ok) return current;
              const word = current.value[0];
              if (current.value.length !== 1 || word === undefined || !Number.isInteger(word) || word < 0 || word > 0xffff)
                return fail(unexpectedResponseKindError("partial word update", current.value));
              writeValues[0] = (word & ~mask) | ((writeValues[0] ?? 0) & mask);
            }
            return this.executeCodecWrite(
              writeValues.map((value, index) => ({
                address: request.addresses[index] ?? sentAddress,
                value,
              })),
              writeMeta,
              route.value,
            );
          }
        : () =>
            this.executeWrite(
              request.addresses[0] ?? sentAddress,
              writeValues,
              request.meta,
              route.value,
            );
    return this.scheduler
      .enqueue(run, {
        priority: meta.priority ?? "manual-write",
        isCurrent: () => route.value.codecIsCurrent() && request.isCurrent(),
        cancelToken: meta.cancelToken,
      })
      .then((result) =>
        request.isCurrent()
          ? this.codecResult(result, route.value)
          : fail(cancelledError("address-transform-revoked")),
      );
  }

  /**
   * codec 路径：按（地址, 值）列表非连续写入。内置 rtu/tcp 不支持，返回能力错误。
   * 一次请求可写任意不连续寄存器（如安川 MEMOBUS 67/010E，≤60）。
   */
  writeRegistersAt(
    entries: CodecWriteEntry[],
    meta: WriteRegistersMeta,
  ): Promise<Result<WriteOutcome>> {
    if (!this.isCodecCurrent()) {
      return Promise.resolve(fail(cancelledError("codec-revoked")));
    }
    const route = this.resolveRequestRoute(meta.route);
    if (!route.ok) return Promise.resolve(route);
    const codec = this.requestCodec(route.value);
    if (codec === null) {
      return Promise.resolve(fail(codecRequiredError()));
    }
    if (this.stateMachine.getState() !== "connected") {
      return Promise.resolve(fail(notConnectedError()));
    }
    const maxWrite = codec.maxWrite ?? MAX_WRITE_QUANTITY;
    if (entries.length < 1 || entries.length > maxWrite) {
      return Promise.resolve(
        fail(quantityOutOfRangeError("write", entries.length)),
      );
    }
    const prepared = this.prepareAddresses(
      entries.map((entry) => entry.address),
      meta,
      route.value,
    );
    if (!prepared.ok) return Promise.resolve(prepared);
    const request = prepared.value;
    const mapped = entries.map((entry, index) => ({
      ...entry,
      address: request.addresses[index] ?? entry.address,
    }));
    if (isRtuBroadcast(this.options.config.protocol, route.value.unitAddress)) {
      return this.enqueueBroadcastWrite(
        () => this.buildCodecWriteAttempt(codec, mapped, route.value).frame,
        {
          source: meta.source,
          protocol: route.value.protocol,
          unitAddress: route.value.unitAddress,
          userAddress: meta.userAddress ?? null,
          sentAddress: mapped[0]?.address ?? null,
          functionCode: null,
          quantity: entries.length,
          pluginId: meta.pluginId ?? route.value.lease?.pluginId ?? this.codecPluginId,
          codecIsCurrent: route.value.codecIsCurrent,
          beforeSend: request.meta.beforeSend,
        },
        request.meta,
        request.isCurrent,
      ).then((result) =>
        request.isCurrent()
          ? this.codecResult(result, route.value)
          : fail(cancelledError("address-transform-revoked")),
      );
    }
    return this.scheduler
      .enqueue(
        () => this.executeCodecWrite(mapped, request.meta, route.value),
        {
          priority: meta.priority ?? "manual-write",
          isCurrent: () => route.value.codecIsCurrent() && request.isCurrent(),
          cancelToken: meta.cancelToken,
        },
      )
      .then((result) =>
        request.isCurrent()
          ? this.codecResult(result, route.value)
          : fail(cancelledError("address-transform-revoked")),
      );
  }

  /** Expand register indices in the active codec's address units before validation. */
  private requestAddresses(
    start: number,
    quantity: number,
    route: ResolvedRequestRoute,
  ): number[] {
    const layout = this.requestCodec(route)?.addressLayout;
    const stride = layout?.stride ?? 1;
    const base = layout?.scalarTypes && Number.isInteger(start) && start >= 0
      ? start - start % stride : start;
    return Array.from({ length: quantity }, (_, index) => base + index * stride);
  }

  /** Capture the request address mapping and reject a missing or replaced transform. */
  private prepareAddresses<T extends ReadRegistersMeta | WriteRegistersMeta>(
    addresses: number[],
    meta: T,
    route: ResolvedRequestRoute,
  ): Result<{ addresses: number[]; meta: T; isCurrent: () => boolean }> {
    const config = route.addressTransform;
    const layout = this.requestCodec(route)?.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
    const invalid = (detail: string) =>
      fail(
        createMamepError({
          code: "ADDRESS_TRANSFORM_INVALID",
          category: "validation",
          retryable: false,
          userMessageKey: "errors.addressTransformInvalid",
          technicalMessage: detail,
        }),
      );
    if (
      addresses.some(
        (address) =>
          !registerRangeFits(address, 1, layout),
      )
    ) {
      return invalid(`Address exceeds the ${layout.bits}-bit range`);
    }
    if (!config?.enabled) return ok({ addresses, meta, isCurrent: () => true });
    const transform = this.options.resolveAddressTransform?.(
      config.transformId,
    );
    if (
      transform == null ||
      (transform.protocol !== this.options.config.protocol &&
        transform.protocol !== route.protocol)
    ) {
      return invalid(`Address transform unavailable: ${config.transformId}`);
    }
    const parameters = config.parameters;
    const mapped: number[] = [];
    try {
      for (const address of addresses) {
        const validated = transform.validate?.(address, parameters);
        if (validated !== undefined && !validated.ok) return validated;
        const result = transform.apply(address, parameters);
        if (!result.ok) return result;
        if (!registerRangeFits(result.value, 1, layout)) {
          return invalid(`transformed address out of range: ${result.value}`);
        }
        if (
          !route.lease && this.codec === null &&
          mapped.length > 0 &&
          result.value !== (mapped[0] ?? 0) + mapped.length
        ) {
          return invalid(
            "Built-in codecs require contiguous transformed addresses",
          );
        }
        mapped.push(result.value);
      }
    } catch (error: unknown) {
      return invalid(
        error instanceof Error ? error.message : "address transform threw",
      );
    }
    const isCurrent = () =>
      this.options.resolveAddressTransform?.(config.transformId) === transform;
    return ok({
      addresses: mapped,
      isCurrent,
      meta: {
        ...meta,
        userAddress: meta.userAddress ?? addresses[0],
        pluginId:
          meta.pluginId ?? route.lease?.pluginId ?? this.codecPluginId ?? transform.pluginId ?? null,
        beforeSend: () =>
          isCurrent()
            ? (meta.beforeSend?.() ?? ok(undefined))
            : fail(cancelledError("address-transform-revoked")),
      },
    });
  }

  /** Recheck after the scheduler resolves, before exposing a result to callers. */
  private codecResult<T>(result: Result<T>, route?: ResolvedRequestRoute): Result<T> {
    return (route?.codecIsCurrent() ?? this.isCodecCurrent())
      ? result
      : fail(cancelledError("codec-revoked"));
  }

  private async executeRead(
    sentAddress: number,
    quantity: number,
    meta: ReadRegistersMeta,
    route: ResolvedRequestRoute,
  ): Promise<Result<number[]>> {
    const decoded = await this.executeExchange<DecodedResponse>(
      () => this.buildReadAttempt(sentAddress, quantity, route),
      {
        source: meta.source,
        unitAddress: route.unitAddress,
        protocol:
          this.options.config.protocol === "rtu"
            ? route.protocol
            : this.protocol,
        userAddress: meta.userAddress ?? null,
        sentAddress,
        functionCode:
          getBasicTablesTcpCodec(route.protocol)?.readFunction ??
          FUNCTION_READ_HOLDING,
        quantity,
        pluginId: meta.pluginId ?? this.codecPluginId,
        beforeSend: meta.beforeSend,
      },
    );
    if (!decoded.ok) return decoded;
    if (decoded.value.kind === "exception") {
      return fail(modbusExceptionError(decoded.value.exceptionCode));
    }
    if (
      decoded.value.kind === "read-holding" ||
      decoded.value.kind === "read-coils" ||
      decoded.value.kind === "read-discrete-inputs" ||
      decoded.value.kind === "read-input-registers"
    ) {
      return ok(decoded.value.values);
    }
    return fail(
      createMamepError({
        code: "UNEXPECTED_RESPONSE_KIND",
        category: "protocol",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.unexpectedResponse",
        technicalMessage: `unexpected response kind for read: ${String(decoded.value)}`,
      }),
    );
  }

  private async executeWrite(
    sentAddress: number,
    values: number[],
    meta: WriteRegistersMeta,
    route: ResolvedRequestRoute,
  ): Promise<Result<WriteOutcome>> {
    const decoded = await this.executeExchange<DecodedResponse>(
      () => this.buildWriteAttempt(sentAddress, values, route),
      {
        source: meta.source,
        unitAddress: route.unitAddress,
        protocol:
          this.options.config.protocol === "rtu"
            ? route.protocol
            : this.protocol,
        userAddress: meta.userAddress ?? null,
        sentAddress,
        functionCode:
          getBasicTablesTcpCodec(route.protocol)?.writeFunction ??
          FUNCTION_WRITE_MULTIPLE,
        quantity: values.length,
        pluginId: meta.pluginId ?? this.codecPluginId,
        beforeSend: meta.beforeSend,
      },
    );
    if (!decoded.ok) return decoded;
    // 写入异常响应（功能码 0x10|0x80）：转失败，与 executeRead 一致；异常不重试（§13.2）。
    if (decoded.value.kind === "exception") {
      return fail(modbusExceptionError(decoded.value.exceptionCode));
    }
    if (
      decoded.value.kind === "write-multiple" ||
      decoded.value.kind === "write-multiple-coils"
    ) {
      return ok({ kind: "write-succeeded-no-verify" });
    }
    return fail(
      createMamepError({
        code: "UNEXPECTED_RESPONSE_KIND",
        category: "protocol",
        severity: "error",
        retryable: false,
        userMessageKey: "errors.unexpectedResponse",
        technicalMessage: `unexpected response kind for write: ${String(decoded.value)}`,
      }),
    );
  }

  /** codec 路径读执行：编解码与分帧全委托 codec。 */
  private async executeCodecRead(
    addresses: number[],
    meta: ReadRegistersMeta,
    route: ResolvedRequestRoute,
  ): Promise<Result<number[]>> {
    const codec = this.requestCodec(route);
    if (codec === null) return fail(codecRequiredError());
    const decoded = await this.executeExchange<CodecDecodedResponse>(
      () => this.buildCodecReadAttempt(codec, addresses, route),
      {
        source: meta.source,
        unitAddress: route.unitAddress,
        protocol: route.protocol,
        userAddress: meta.userAddress ?? null,
        sentAddress: addresses[0] ?? null,
        functionCode:
          getBasicTablesRtuCodec(route.protocol)?.readFunction ?? null,
        quantity: addresses.length,
        pluginId: meta.pluginId ?? route.lease?.pluginId ?? this.codecPluginId,
        codecIsCurrent: route.codecIsCurrent,
        beforeSend: meta.beforeSend,
      },
    );
    if (!route.codecIsCurrent()) return fail(cancelledError("codec-revoked"));
    if (!decoded.ok) return decoded;
    if (decoded.value.kind === "exception") {
      return fail(this.mapCodecException(codec, decoded.value.exceptionCode));
    }
    if (decoded.value.kind === "read") {
      return ok(decoded.value.values);
    }
    return fail(unexpectedResponseKindError("codec read", decoded.value));
  }

  /** codec 路径写执行：编解码与分帧全委托 codec。 */
  private async executeCodecWrite(
    entries: CodecWriteEntry[],
    meta: WriteRegistersMeta,
    route: ResolvedRequestRoute,
  ): Promise<Result<WriteOutcome>> {
    const codec = this.requestCodec(route);
    if (codec === null) return fail(codecRequiredError());
    const decoded = await this.executeExchange<CodecDecodedResponse>(
      () => this.buildCodecWriteAttempt(codec, entries, route),
      {
        source: meta.source,
        unitAddress: route.unitAddress,
        protocol: route.protocol,
        userAddress: meta.userAddress ?? null,
        sentAddress: entries[0]?.address ?? null,
        functionCode:
          getBasicTablesRtuCodec(route.protocol)?.writeFunction ?? null,
        quantity: entries.length,
        pluginId: meta.pluginId ?? route.lease?.pluginId ?? this.codecPluginId,
        codecIsCurrent: route.codecIsCurrent,
        beforeSend: meta.beforeSend,
      },
    );
    if (!route.codecIsCurrent()) return fail(cancelledError("codec-revoked"));
    if (!decoded.ok) return decoded;
    if (decoded.value.kind === "exception") {
      return fail(this.mapCodecException(codec, decoded.value.exceptionCode));
    }
    if (decoded.value.kind === "write") {
      return ok({ kind: "write-succeeded-no-verify" });
    }
    return fail(unexpectedResponseKindError("codec write", decoded.value));
  }

  /**
   * RTU 广播写（地址 0）入队：经调度器串行发送一次，不等待应答。
   * 不回读、不自动重试（无法判断设备是否已执行，重试可能重复写入）。
   */
  private enqueueBroadcastWrite(
    buildFrame: () => Uint8Array,
    exchange: ExchangeMeta,
    meta: WriteRegistersMeta,
    isTransformCurrent: () => boolean,
  ): Promise<Result<WriteOutcome>> {
    return this.scheduler.enqueue(
      () => this.executeBroadcastWrite(buildFrame, exchange),
      {
        priority: meta.priority ?? "manual-write",
        cancelToken: meta.cancelToken,
        isCurrent: () => (exchange.codecIsCurrent?.() ?? this.isCodecCurrent()) && isTransformCurrent(),
      },
    );
  }

  /** RTU 广播写执行：发送一帧，静默等待后视为写入成功；无应答不计为失败。 */
  private async executeBroadcastWrite(
    buildFrame: () => Uint8Array,
    meta: ExchangeMeta,
  ): Promise<Result<WriteOutcome>> {
    if (this.stateMachine.getState() !== "connected") {
      return fail(notConnectedError());
    }
    if (!(meta.codecIsCurrent?.() ?? this.isCodecCurrent())) return fail(cancelledError("codec-revoked"));
    const authorized = meta.beforeSend?.();
    if (authorized !== undefined && !authorized.ok) return authorized;
    const frame = buildFrame();
    const stillAuthorized = meta.beforeSend?.();
    if (stillAuthorized !== undefined && !stillAuthorized.ok)
      return stillAuthorized;
    if (!(meta.codecIsCurrent?.() ?? this.isCodecCurrent())) return fail(cancelledError("codec-revoked"));

    const startedAt = this.options.clock.now();
    this.emitLog({
      timestamp: startedAt,
      direction: "request",
      bytes: frame,
      protocol: meta.protocol ?? this.protocol,
      slaveAddress: meta.unitAddress,
      functionCode: meta.functionCode,
      userAddress: meta.userAddress,
      sentAddress: meta.sentAddress,
      quantity: meta.quantity,
      attempt: 1,
      status: "success",
      errorCode: null,
      exceptionCode: null,
      source: meta.source,
      pluginId: meta.pluginId,
      durationMs: null,
    });
    if (!(meta.codecIsCurrent?.() ?? this.isCodecCurrent())) return fail(cancelledError("codec-revoked"));
    const writeResult = await this.options.transport.write(frame);
    if (!writeResult.ok) {
      this.emitExchangeLog(
        new Uint8Array(0),
        1,
        startedAt,
        meta,
        "failure",
        writeResult.error.code,
        null,
      );
      return fail(writeResult.error);
    }
    // 广播无应答：静默等待后结束；等待期间调度器保持串行，不会并发发下一帧。
    await new Promise<void>((resolve) => {
      this.options.clock.schedule(
        resolve,
        this.options.broadcastSettleMs ?? DEFAULT_BROADCAST_SETTLE_MS,
      );
    });
    this.emitExchangeLog(
      new Uint8Array(0),
      1,
      startedAt,
      meta,
      "success",
      null,
      null,
    );
    return ok({ kind: "write-succeeded-no-verify" });
  }

  /** 构建 codec 读尝试（frame + expect + parser）。 */
  private buildCodecReadAttempt(
    codec: ProtocolCodec,
    addresses: number[],
    route: ResolvedRequestRoute,
  ): {
    frame: Uint8Array;
    expect: CodecExpect;
    parser: FrameParser;
  } {
    const request: CodecReadRequest = {
      slaveAddress: route.unitAddress,
      addresses,
    };
    const expect: CodecExpect = {
      protocolId: codec.protocolId,
      kind: "read",
      request,
    };
    return {
      frame: codec.encodeRead(request),
      expect,
      parser: codec.parserFactory(expect),
    };
  }

  /** 构建 codec 写尝试（frame + expect + parser）。 */
  private buildCodecWriteAttempt(
    codec: ProtocolCodec,
    entries: CodecWriteEntry[],
    route: ResolvedRequestRoute,
  ): {
    frame: Uint8Array;
    expect: CodecExpect;
    parser: FrameParser;
  } {
    const request: CodecWriteRequest = {
      slaveAddress: route.unitAddress,
      entries,
    };
    const expect: CodecExpect = {
      protocolId: codec.protocolId,
      kind: "write",
      request,
    };
    return {
      frame: codec.encodeWrite(request),
      expect,
      parser: codec.parserFactory(expect),
    };
  }

  /** 异常响应 → MamepError：优先 codec 自定义映射，缺省走通用设备异常。 */
  private mapCodecException(
    codec: ProtocolCodec,
    exceptionCode: number,
  ): MamepError {
    return (
      codec.mapException?.(exceptionCode) ?? modbusExceptionError(exceptionCode)
    );
  }

  private async executeExchange<TDecoded extends AnyDecodedResponse>(
    buildAttempt: () => SessionAttempt,
    meta: ExchangeMeta,
  ): Promise<Result<TDecoded>> {
    const maxAttempts = meta.attempts ?? this.options.config.retryCount + 1;
    let lastResult: Result<TDecoded> | null = null;

    const isCurrent = meta.codecIsCurrent ?? this.isCodecCurrent;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this.stateMachine.getState() !== "connected") {
        return fail(notConnectedError());
      }

      if (!isCurrent()) return fail(cancelledError("codec-revoked"));
      const authorized = meta.beforeSend?.();
      if (authorized !== undefined && !authorized.ok) return authorized;
      if (!isCurrent()) return fail(cancelledError("codec-revoked"));
      const attemptBundle = buildAttempt();
      const stillAuthorized = meta.beforeSend?.();
      if (stillAuthorized !== undefined && !stillAuthorized.ok)
        return stillAuthorized;
      if (!isCurrent()) return fail(cancelledError("codec-revoked"));
      const { frame } = attemptBundle;
      const startedAt = this.options.clock.now();
      this.emitLog({
        timestamp: startedAt,
        direction: "request",
        bytes: frame,
        protocol: meta.protocol ?? this.protocol,
        slaveAddress: meta.unitAddress,
        functionCode: meta.functionCode,
        userAddress: meta.userAddress,
        sentAddress: meta.sentAddress,
        quantity: meta.quantity,
        attempt,
        status: "success",
        errorCode: null,
        exceptionCode: null,
        source: meta.source,
        pluginId: meta.pluginId,
        durationMs: null,
      });

      // 先注册数据监听，再写字节，避免设备响应在监听建立前到达而丢失。
      const parser: SessionFrameParser =
        attemptBundle.parser !== undefined
          ? attemptBundle.parser
          : builtinParserFor(attemptBundle.expect);
      const exchange = this.startExchange(parser, isCurrent);
      const sendAuthorization = meta.beforeSend?.();
      if (sendAuthorization !== undefined && !sendAuthorization.ok) {
        exchange.cancel("authorization-revoked-before-send");
        return sendAuthorization;
      }
      if (!isCurrent()) {
        exchange.cancel("codec-revoked");
        return fail(cancelledError("codec-revoked"));
      }
      const writeResult = await this.options.transport.write(frame);
      if (!writeResult.ok) {
        exchange.cancel("write-failed");
        lastResult = fail(writeResult.error);
        this.emitExchangeLog(
          new Uint8Array(0),
          attempt,
          startedAt,
          meta,
          "failure",
          writeResult.error.code,
          null,
        );
        continue;
      }
      // 超时从完整请求实际发送后开始（§13.1）。
      exchange.startTimeout();

      const single = await exchange.promise;
      if (!isCurrent()) {
        this.emitExchangeLog(
          new Uint8Array(0),
          attempt,
          startedAt,
          meta,
          "failure",
          "CANCELLED",
          null,
        );
        return fail(cancelledError("codec-revoked"));
      }
      if (single.ok) {
        const decoded = single.value.result as TDecoded;
        if (decoded.kind === "exception") {
          this.emitExchangeLog(
            single.value.frame,
            attempt,
            startedAt,
            meta,
            "failure",
            `MODBUS_EXCEPTION_${decoded.exceptionCode.toString(16).toUpperCase().padStart(2, "0")}`,
            decoded.exceptionCode,
          );
          return ok(decoded);
        }
        this.emitExchangeLog(
          single.value.frame,
          attempt,
          startedAt,
          meta,
          "success",
          null,
          null,
        );
        return ok(decoded);
      }

      this.emitExchangeLog(
        new Uint8Array(0),
        attempt,
        startedAt,
        meta,
        single.error.category === "timeout" ? "timeout" : "failure",
        single.error.code,
        null,
      );
      lastResult = fail(single.error);

      if (!this.shouldRetry(single.error)) {
        return single;
      }
    }

    return lastResult ?? fail(notConnectedError());
  }

  private shouldRetry(error: MamepError): boolean {
    if (!error.retryable) return false;
    // 仅超时与临时传输错误可重试；Modbus 异常与协议不匹配不重试（§13.2）。
    return error.category === "timeout" || error.category === "transport";
  }

  /** 构建单次读尝试（frame + expect）：TCP 每次尝试（含重试）使用新 Transaction ID（§12.2）。 */
  private buildReadAttempt(
    sentAddress: number,
    quantity: number,
    route: ResolvedRequestRoute,
  ): {
    frame: Uint8Array;
    expect: ExpectedResponse | TcpExpectedResponse;
  } {
    if (this.protocol === "tcp") {
      const transactionId = this.allocateTransactionId();
      const basicCodec = getBasicTablesTcpCodec(route.protocol);
      if (basicCodec !== undefined) {
        return basicCodec.buildReadAttempt(
          transactionId,
          route.unitAddress,
          sentAddress,
          quantity,
        );
      }
      return {
        frame: encodeTcpReadHoldingRegistersRequest({
          transactionId,
          unitId: route.unitAddress,
          startAddress: sentAddress,
          quantity,
        }),
        expect: {
          kind: "read-holding",
          transactionId,
          unitId: route.unitAddress,
          startAddress: sentAddress,
          quantity,
        },
      };
    }
    return {
      frame: encodeReadHoldingRegistersRequest({
        slaveAddress: route.unitAddress,
        startAddress: sentAddress,
        quantity,
      }),
      expect: {
        kind: "read-holding",
        slaveAddress: route.unitAddress,
        startAddress: sentAddress,
        quantity,
      },
    };
  }

  /** 构建单次写尝试（frame + expect，FC0x10 多值）：TCP 每次尝试使用新 Transaction ID。 */
  private buildWriteAttempt(
    sentAddress: number,
    values: number[],
    route: ResolvedRequestRoute,
  ): {
    frame: Uint8Array;
    expect: ExpectedResponse | TcpExpectedResponse;
  } {
    if (this.protocol === "tcp") {
      const transactionId = this.allocateTransactionId();
      const basicCodec = getBasicTablesTcpCodec(route.protocol);
      if (basicCodec !== undefined) {
        return basicCodec.buildWriteAttempt(
          transactionId,
          route.unitAddress,
          sentAddress,
          values,
        );
      }
      return {
        frame: encodeTcpWriteMultipleRegistersRequest({
          transactionId,
          unitId: route.unitAddress,
          startAddress: sentAddress,
          values,
        }),
        expect: {
          kind: "write-multiple",
          transactionId,
          unitId: route.unitAddress,
          address: sentAddress,
          quantity: values.length,
        },
      };
    }
    return {
      frame: encodeWriteMultipleRegistersRequest({
        slaveAddress: route.unitAddress,
        startAddress: sentAddress,
        values,
      }),
      expect: {
        kind: "write-multiple",
        slaveAddress: route.unitAddress,
        address: sentAddress,
        quantity: values.length,
      },
    };
  }

  /** TCP Transaction ID：16 位递增回绕（§8.7）；RTU 无事务 ID（不使用，返回 0）。 */
  private allocateTransactionId(): number {
    const tid = this.nextTransactionId;
    this.nextTransactionId = (this.nextTransactionId + 1) & 0xffff;
    return tid;
  }

  /** 日志字段 slaveAddressOrUnitId：RTU 为当前从站地址，TCP 为 Unit ID。 */
  private logUnitAddress(): number {
    return this.protocol === "tcp" || this.codec?.transport === "tcp"
      ? this.unitId
      : this.slaveAddress;
  }

  private startExchange(
    parser: SessionFrameParser,
    isCurrent: () => boolean,
  ): PendingExchange {
    const cancelToken = createCancellationToken();
    let settled = false;
    let timeoutHandle: { cancel(): void } | null = null;
    let unsubscribeData: (() => void) | null = null;
    let resolvePromise: (
      result: Result<{ result: AnyDecodedResponse; frame: Uint8Array }>,
    ) => void = () => {};

    const finish = (
      result: Result<{ result: AnyDecodedResponse; frame: Uint8Array }>,
    ): void => {
      if (settled) return;
      settled = true;
      timeoutHandle?.cancel();
      unsubscribeData?.();
      if (this.pendingExchange?.cancelToken === cancelToken) {
        this.pendingExchange = null;
      }
      resolvePromise(result);
    };

    const promise = new Promise<
      Result<{ result: AnyDecodedResponse; frame: Uint8Array }>
    >((resolve) => {
      resolvePromise = resolve;
    });

    unsubscribeData = this.options.transport.onData((chunk) => {
      // Keep the serial exchange bounded, but never call a revoked plugin parser.
      if (!isCurrent()) return;
      const parsed = parser.push(chunk);
      if (!parsed.done) return;
      if (parsed.outcome.ok) {
        finish(ok({ result: parsed.outcome.value, frame: parsed.frame }));
      } else {
        finish(parsed.outcome);
      }
    });

    const exchange: PendingExchange = {
      cancelToken,
      cancel: (reason) => finish(fail(cancelledError(reason))),
      startTimeout: () => {
        timeoutHandle = this.options.clock.schedule(
          () =>
            finish(fail(timeoutError(this.options.config.requestTimeoutMs))),
          this.options.config.requestTimeoutMs,
        );
      },
      promise,
    };
    this.pendingExchange = exchange;
    return exchange;
  }

  private emitExchangeLog(
    bytes: Uint8Array,
    attempt: number,
    startedAt: number,
    meta: ExchangeMeta,
    status: "success" | "failure" | "timeout",
    errorCode: string | null,
    exceptionCode: number | null,
  ): void {
    this.emitLog({
      timestamp: this.options.clock.now(),
      direction: "response",
      bytes,
      protocol: meta.protocol ?? this.protocol,
      slaveAddress: meta.unitAddress,
      functionCode: meta.functionCode,
      userAddress: meta.userAddress,
      sentAddress: meta.sentAddress,
      quantity: meta.quantity,
      attempt,
      status,
      errorCode,
      exceptionCode,
      source: meta.source,
      pluginId: meta.pluginId,
      durationMs: this.options.clock.now() - startedAt,
    });
  }

  private emitLog(event: CommunicationLogEvent): void {
    this.options.onLog?.(event);
  }
}
