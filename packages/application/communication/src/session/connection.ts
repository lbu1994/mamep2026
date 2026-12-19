import {
  snapshotRequestRoute,
  type MamepError,
  type RequestRoute,
  type Result,
  type RtuConnectionProfile,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";
import type { CodecLease, RegisteredCodec } from "../codec/codec";
import { getBasicTablesCodec } from "../codec/basic-tables-codec";
import { ConnectionStateMachine, type ConnectionState } from "./connection-state-machine";
import type { CommunicationLogEvent } from "./log-event";
import { RequestScheduler } from "../scheduler/request-scheduler";
import {
  type ResolvedRequestRoute,
  type PendingExchange,
  type SessionOptions,
} from "./session-types";
import {
  cancelledError,
  codecNotFoundError,
  requestRouteInvalidError,
  requestRouteProtocolMismatchError,
} from "./session-errors";

// Separate host runtimes must not produce the same connection or request IDs.
const connectionIdPrefix = Math.random().toString(36).slice(2);

let nextConnectionId = 0;

export abstract class SessionConnection {
  protected connectionId = `connection-${connectionIdPrefix}-${++nextConnectionId}`;

  protected nextReadRequestId = 0;

  readonly stateMachine = new ConnectionStateMachine();

  protected readonly options: SessionOptions;

  protected readonly scheduler: RequestScheduler;

  protected pendingExchange: PendingExchange | null = null;

  /** 会话协议：rtu / tcp / codecId。 */
  protected readonly protocol: string;

  /** 自定义协议 codec（protocol 为 codecId 时非空；内置 rtu/tcp 为 null，走内置路径）。 */
  protected readonly codec: RegisteredCodec | null;

  protected readonly codecPluginId: string | null;

  /** Captured registration identity; a replacement requires a new session. */
  protected readonly isCodecCurrent: () => boolean;

  /** TCP Unit ID（MBAP 单元标识，默认 0）：连接后可经 setUnitId 动态更新。 */
  private unitId: number;

  /** 当前从站地址（RTU）：连接后可动态更新（每表独立设置）。 */
  private slaveAddress: number;

  /** TCP Transaction ID 计数器：16 位递增回绕，连接时重置（§8.7）。 */
  protected nextTransactionId = 0;

  constructor(options: SessionOptions) {
    this.options = options;
    this.protocol = options.protocol ?? options.config.protocol;
    // 通用注册表）：内置 rtu/tcp 走既有内置路径（双轨零回归）；
    // codecId 从注册表解析，未知即构造期报错（不静默回退）。
    if (this.protocol !== "rtu" && this.protocol !== "tcp") {
      const lease = options.codecRegistry?.capture(this.protocol);
      if (!lease) {
        throw codecNotFoundError(this.protocol);
      }
      if (
        options.config.protocol === "tcp" &&
        lease.codec.transport !== "tcp" &&
        lease.codec.transport !== "modbus"
      ) {
        throw requestRouteProtocolMismatchError(this.protocol, "tcp");
      }
      if (options.config.protocol === "rtu" && lease.codec.transport === "tcp") {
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
    if (!lease || (lease.codec.transport !== "modbus" && lease.codec.transport !== transport))
      return undefined;
    return lease;
  }

  /** Accept compatible routes on one connection and scheduler. */
  addressLayoutForRoute(route?: RequestRoute) {
    const resolved = this.resolveRequestRoute(route);
    return resolved.ok ? this.requestCodec(resolved.value)?.addressLayout : undefined;
  }

  supportsProtocol(protocol: string): boolean {
    return this.supportsFixedProtocol(protocol) || this.captureRouteCodec(protocol) !== undefined;
  }

  /**
   * 会话可直接承载的固定协议：自身协议、底层 RTU/TCP 连接级路由、核心基础表。
   * 插件 codec 固定会话也允许后两者，使不依赖表协议的设备级命令（如厂商
   * Enter）能按当前连接发送标准 Modbus 请求。
   */
  private supportsFixedProtocol(protocol: string): boolean {
    return (
      protocol === this.protocol ||
      protocol === this.options.config.protocol ||
      getBasicTablesCodec(protocol) !== undefined
    );
  }

  /** Select the codec from the captured route; plugin sessions keep their leased codec. */
  protected requestCodec(route: ResolvedRequestRoute): RegisteredCodec | null {
    if (route.lease) return route.lease.codec;
    if (
      this.protocol === "tcp" ||
      this.protocol === "rtu" ||
      getBasicTablesCodec(this.protocol) !== undefined
    ) {
      return getBasicTablesCodec(route.protocol) ?? null;
    }
    // 插件 codec 固定会话：自己的 codec，或由底层连接承载的标准/基础表路由。
    if (route.protocol !== this.protocol) {
      return getBasicTablesCodec(route.protocol) ?? null;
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
  protected resolveRequestRoute(route: RequestRoute | undefined): Result<ResolvedRequestRoute> {
    const unitAddress = route?.unitAddress ?? this.logUnitAddress();
    if (!Number.isInteger(unitAddress) || unitAddress < 0 || unitAddress > 255) {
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
    const checkCodec = () => (isCurrent() ? ok(undefined) : fail(cancelledError("codec-revoked")));
    if (!config?.enabled) return checkCodec;
    const transform = this.options.resolveAddressTransform?.(config.transformId);
    return () =>
      transform != null && this.options.resolveAddressTransform?.(config.transformId) === transform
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
      if (!this.stateMachine.transition("failed").ok) this.stateMachine.forceState("failed");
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

  protected deviceTransfer: {
    authorize: () => Result<void>;
    pluginId: string;
    token: string;
    unit: number;
    busy: boolean;
    timer: { cancel(): void };
    deadline: number;
  } | null = null;

  protected transferSequence = 0;

  protected readonly transferListeners = new Set<(active: boolean) => void>();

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
    if (current === null || (pluginId !== undefined && current.pluginId !== pluginId)) return;
    current.timer.cancel();
    this.deviceTransfer = null;
    this.scheduler.release(current.token);
    for (const listener of this.transferListeners) listener(false);
  }

  /** Settle cancelled queued requests without cancelling another caller's work. */
  cancelPendingRequests(): void {
    this.scheduler.removeCancelled();
  }

  /** 日志字段 slaveAddressOrUnitId：RTU 为当前从站地址，TCP 为 Unit ID。 */
  private logUnitAddress(): number {
    return this.options.config.protocol === "tcp" ? this.unitId : this.slaveAddress;
  }

  protected emitLog(event: CommunicationLogEvent): void {
    this.options.onLog?.(event);
  }
}
