import { validDevicePdu } from "@mamep2026/domain";
import { devicePduFrame, devicePduParser } from "../codec/device-pdu";
import { type MamepError, type Result } from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";
import {
  encodeReadHoldingRegistersRequest,
  encodeTcpReadHoldingRegistersRequest,
  encodeTcpWriteMultipleRegistersRequest,
  encodeWriteMultipleRegistersRequest,
  type ExpectedResponse,
  type TcpExpectedResponse,
} from "@mamep2026/protocol-modbus";
import type {
  CodecExpect,
  CodecReadRequest,
  CodecWriteEntry,
  CodecWriteRequest,
  FrameParser,
  RegisteredCodec,
} from "../codec/codec";
import { builtinFrameParser } from "../codec/tcp-frame-parser";
import { createCancellationToken } from "../scheduler/cancellation";
import {
  type ExchangeMeta,
  type ResolvedRequestRoute,
  type AnyDecodedResponse,
  type SessionFrameParser,
  type SessionAttempt,
  type PendingExchange,
} from "./session-types";
import {
  cancelledError,
  notConnectedError,
  timeoutError,
  modbusExceptionError,
} from "./session-errors";
import { SessionConnection } from "./connection";

/** 内置路径分帧解析器：RTU 期望响应含 slaveAddress；TCP 含 transactionId/unitId（无歧义判别）。 */
function builtinParserFor(expect: ExpectedResponse | TcpExpectedResponse): SessionFrameParser {
  return builtinFrameParser(expect);
}

export abstract class SessionExchange extends SessionConnection {
  /** 构建 codec 读尝试（frame + expect + parser）。 */
  protected buildCodecReadAttempt(
    codec: RegisteredCodec,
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
    if (codec.transport === "modbus")
      return this.pduAttempt(codec, codec.encodeRead(request), expect);
    return {
      frame: codec.encodeRead(request),
      expect,
      parser: codec.parserFactory(expect),
    };
  }

  private pduAttempt(
    codec: import("../codec/codec").ModbusPduCodec,
    pdu: Uint8Array,
    expect: CodecExpect,
  ) {
    const unit = expect.request.slaveAddress;
    const tcp = this.options.config.protocol === "tcp";
    const transaction = tcp ? this.allocateTransactionId() : 0;
    const request = { pdu: Array.from(pdu), response: codec.responseLength(expect) };
    if (!validDevicePdu(request))
      throw new RangeError("Invalid Modbus PDU or response length rule");
    const envelope = devicePduParser(request, unit, tcp, transaction, true);
    const parser: FrameParser = {
      push(chunk) {
        const result = envelope.push(chunk);
        if (!result.done || !result.outcome.ok) return result;
        const payload = tcp ? result.frame.subarray(7) : result.frame.subarray(1, -2);
        return { ...result, outcome: codec.decodeResponse(payload, expect) };
      },
    };
    return { frame: devicePduFrame(request, unit, tcp, transaction), expect, parser };
  }

  /** 构建 codec 写尝试（frame + expect + parser）。 */
  protected buildCodecWriteAttempt(
    codec: RegisteredCodec,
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
    if (codec.transport === "modbus")
      return this.pduAttempt(codec, codec.encodeWrite(request), expect);
    return {
      frame: codec.encodeWrite(request),
      expect,
      parser: codec.parserFactory(expect),
    };
  }

  /** 异常响应 → MamepError：优先 codec 自定义映射，缺省走通用设备异常。 */
  protected mapCodecException(codec: RegisteredCodec, exceptionCode: number): MamepError {
    return codec.mapException?.(exceptionCode) ?? modbusExceptionError(exceptionCode);
  }
  protected async executeExchange<TDecoded extends AnyDecodedResponse>(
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
      if (stillAuthorized !== undefined && !stillAuthorized.ok) return stillAuthorized;
      if (!isCurrent()) return fail(cancelledError("codec-revoked"));
      const { frame } = attemptBundle;
      const startedAt = this.options.clock.now();
      this.emitRequestLog(startedAt, frame, attempt, meta);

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
        this.emitResponseLog(decoded, single.value.frame, attempt, startedAt, meta);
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

  private emitRequestLog(
    startedAt: number,
    frame: Uint8Array,
    attempt: number,
    meta: ExchangeMeta,
  ): void {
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
      traceId: meta.traceId,
      pluginId: meta.pluginId,
      durationMs: null,
    });
  }
  private emitResponseLog(
    decoded: AnyDecodedResponse,
    frame: Uint8Array,
    attempt: number,
    startedAt: number,
    meta: ExchangeMeta,
  ): void {
    if (decoded.kind === "exception") {
      this.emitExchangeLog(
        frame,
        attempt,
        startedAt,
        meta,
        "failure",
        `MODBUS_EXCEPTION_${decoded.exceptionCode.toString(16).toUpperCase().padStart(2, "0")}`,
        decoded.exceptionCode,
      );
      return;
    }
    this.emitExchangeLog(frame, attempt, startedAt, meta, "success", null, null);
  }

  private shouldRetry(error: MamepError): boolean {
    if (!error.retryable) return false;
    // 仅超时与临时传输错误可重试；Modbus 异常与协议不匹配不重试（§13.2）。
    return error.category === "timeout" || error.category === "transport";
  }

  /** 构建单次读尝试（frame + expect）：TCP 每次尝试（含重试）使用新 Transaction ID（§12.2）。 */
  protected buildReadAttempt(
    sentAddress: number,
    quantity: number,
    route: ResolvedRequestRoute,
  ): {
    frame: Uint8Array;
    expect: ExpectedResponse | TcpExpectedResponse;
  } {
    if (this.protocol === "tcp") {
      const transactionId = this.allocateTransactionId();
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
  protected buildWriteAttempt(
    sentAddress: number,
    values: number[],
    route: ResolvedRequestRoute,
  ): {
    frame: Uint8Array;
    expect: ExpectedResponse | TcpExpectedResponse;
  } {
    if (this.protocol === "tcp") {
      const transactionId = this.allocateTransactionId();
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
  protected allocateTransactionId(): number {
    const tid = this.nextTransactionId;
    this.nextTransactionId = (this.nextTransactionId + 1) & 0xffff;
    return tid;
  }

  private startExchange(parser: SessionFrameParser, isCurrent: () => boolean): PendingExchange {
    const cancelToken = createCancellationToken();
    let settled = false;
    let timeoutHandle: { cancel(): void } | null = null;
    let unsubscribeData: (() => void) | null = null;
    let resolvePromise: (
      result: Result<{ result: AnyDecodedResponse; frame: Uint8Array }>,
    ) => void = () => {};

    const finish = (result: Result<{ result: AnyDecodedResponse; frame: Uint8Array }>): void => {
      if (settled) return;
      settled = true;
      timeoutHandle?.cancel();
      unsubscribeData?.();
      if (this.pendingExchange?.cancelToken === cancelToken) {
        this.pendingExchange = null;
      }
      resolvePromise(result);
    };

    const promise = new Promise<Result<{ result: AnyDecodedResponse; frame: Uint8Array }>>(
      (resolve) => {
        resolvePromise = resolve;
      },
    );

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
          () => finish(fail(timeoutError(this.options.config.requestTimeoutMs))),
          this.options.config.requestTimeoutMs,
        );
      },
      promise,
    };
    this.pendingExchange = exchange;
    return exchange;
  }

  protected emitExchangeLog(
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
      traceId: meta.traceId,
      pluginId: meta.pluginId,
      durationMs: this.options.clock.now() - startedAt,
    });
  }
}
