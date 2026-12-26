import {
  type AddressTransform,
  type RequestRoute,
  type Result,
  type RtuConnectionProfile,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import {
  type DecodedRtuResponse,
  type DecodedTcpResponse,
  type ExpectedResponse,
  type TcpExpectedResponse,
} from "@mamep2026/protocol-modbus";
import type {
  CodecDecodedResponse,
  CodecExpect,
  CodecRegistry,
  CodecLease,
  FrameParser,
} from "../codec/codec";
import { type CancellationToken } from "../scheduler/cancellation";
import type { Clock } from "../scheduler/clock";
import { type ConnectionState } from "./connection-state-machine";
import type { CommunicationLogEvent, RequestSource } from "./log-event";
import { type RequestPriority } from "../scheduler/request-scheduler";
import type { TransportPort } from "../transport/transport-port";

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
  traceId?: string | undefined;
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

export interface ExchangeMeta {
  traceId?: string | undefined;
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

export type ResolvedRequestRoute = Readonly<RequestRoute> & {
  readonly lease?: CodecLease;
  readonly codecIsCurrent: () => boolean;
};

/** 会话协议：rtu（默认）/ tcp（TCP 接线）。 */
export type SessionProtocol = "rtu" | "tcp";

/** 内置 RTU 与 TCP 解码结果的公共形态（kind 判别兼容）。 */
export type DecodedResponse = DecodedRtuResponse | DecodedTcpResponse;

/** 全部解码结果（内置 + codec）：判别名互斥，可安全判别。 */
export type AnyDecodedResponse = DecodedResponse | CodecDecodedResponse;

/** 会话内部统一的分帧解析器形态：宿主 Modbus 分帧与自定义整帧插件均使用此接口。 */
export interface SessionFrameParser {
  push(
    chunk: Uint8Array,
  ): { done: false } | { done: true; outcome: Result<AnyDecodedResponse>; frame: Uint8Array };
}

/** 单次交换尝试：内置路径（内置 expect，无 parser）或 codec 路径（CodecExpect + codec parser）。 */
export type SessionAttempt =
  | {
      frame: Uint8Array;
      expect: ExpectedResponse | TcpExpectedResponse;
      parser?: undefined;
    }
  | { frame: Uint8Array; expect: CodecExpect; parser: FrameParser };

export interface PendingExchange {
  cancelToken: CancellationToken;
  /** 取消当前等待并失败返回（disconnect / 资源释放用）。 */
  cancel: (reason: string) => void;
  /** 写入完成后开始超时计时（超时从完整请求实际发送后开始）。 */
  startTimeout: () => void;
  promise: Promise<Result<{ result: AnyDecodedResponse; frame: Uint8Array }>>;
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
