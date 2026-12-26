import {
  createMamepError,
  DEFAULT_ADDRESS_LAYOUT,
  registerRangeFits,
  validateWordWriteMask,
  type Result,
} from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";
import { FUNCTION_READ_HOLDING, FUNCTION_WRITE_MULTIPLE } from "@mamep2026/protocol-modbus";
import type { CodecDecodedResponse, CodecWriteEntry, RegisteredCodec } from "../codec/codec";
import { getBasicTablesCodec } from "../codec/basic-tables-codec";
import { broadcastReadNotAllowedError, isRtuBroadcast, DEFAULT_BROADCAST_SETTLE_MS } from "./broadcast";
import {
  type WriteOutcome,
  type ReadRegistersMeta,
  type WriteRegistersMeta,
  type ExchangeMeta,
  type ResolvedRequestRoute,
  type DecodedResponse,
} from "./session-types";
import { SessionExchange } from "./exchange";
import {
  cancelledError,
  notConnectedError,
  codecRequiredError,
  modbusExceptionError,
  unexpectedResponseKindError,
} from "./session-errors";

export abstract class RegisterOperations extends SessionExchange {
  /** Expand register indices in the active codec's address units before validation. */
  protected requestAddresses(start: number, quantity: number, route: ResolvedRequestRoute): number[] {
    const layout = this.requestCodec(route)?.addressLayout;
    const stride = layout?.stride ?? 1;
    return Array.from({ length: quantity }, (_, index) => start + index * stride);
  }

  /** Capture the request address mapping and reject a missing or replaced transform. */
  protected prepareAddresses<T extends ReadRegistersMeta | WriteRegistersMeta>(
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
    if (addresses.some((address) => !registerRangeFits(address, 1, layout))) {
      return invalid(`Address exceeds the ${layout.bits}-bit range`);
    }
    if (!config?.enabled) return ok({ addresses, meta, isCurrent: () => true });
    const transform = this.options.resolveAddressTransform?.(config.transformId);
    if (
      transform == null ||
      (transform.protocol !== this.options.config.protocol && transform.protocol !== route.protocol)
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
          !route.lease &&
          this.codec === null &&
          mapped.length > 0 &&
          result.value !== (mapped[0] ?? 0) + mapped.length
        ) {
          return invalid("Built-in codecs require contiguous transformed addresses");
        }
        mapped.push(result.value);
      }
    } catch (error: unknown) {
      return invalid(error instanceof Error ? error.message : "address transform threw");
    }
    const isCurrent = () => this.options.resolveAddressTransform?.(config.transformId) === transform;
    return ok({
      addresses: mapped,
      isCurrent,
      meta: {
        ...meta,
        userAddress: meta.userAddress ?? addresses[0],
        pluginId: meta.pluginId ?? route.lease?.pluginId ?? this.codecPluginId ?? transform.pluginId ?? null,
        beforeSend: () =>
          isCurrent()
            ? (meta.beforeSend?.() ?? ok(undefined))
            : fail(cancelledError("address-transform-revoked")),
      },
    });
  }

  /** Recheck after the scheduler resolves, before exposing a result to callers. */
  protected codecResult<T>(result: Result<T>, route?: ResolvedRequestRoute): Result<T> {
    return (route?.codecIsCurrent() ?? this.isCodecCurrent())
      ? result
      : fail(cancelledError("codec-revoked"));
  }

  protected async executeRead(
    sentAddress: number,
    quantity: number,
    meta: ReadRegistersMeta,
    route: ResolvedRequestRoute,
  ): Promise<Result<number[]>> {
    const decoded = await this.executeExchange<DecodedResponse>(
      () => this.buildReadAttempt(sentAddress, quantity, route),
      {
        source: meta.source,
        traceId: meta.traceId,
        unitAddress: route.unitAddress,
        protocol: this.options.config.protocol === "rtu" ? route.protocol : this.protocol,
        userAddress: meta.userAddress ?? null,
        sentAddress,
        functionCode: getBasicTablesCodec(route.protocol)?.readFunction ?? FUNCTION_READ_HOLDING,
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

  protected async executeWrite(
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
        protocol: this.options.config.protocol === "rtu" ? route.protocol : this.protocol,
        userAddress: meta.userAddress ?? null,
        sentAddress,
        functionCode: getBasicTablesCodec(route.protocol)?.writeFunction ?? FUNCTION_WRITE_MULTIPLE,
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
    if (decoded.value.kind === "write-multiple" || decoded.value.kind === "write-multiple-coils") {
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
  protected async executeCodecRead(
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
        traceId: meta.traceId,
        unitAddress: route.unitAddress,
        protocol: route.protocol,
        userAddress: meta.userAddress ?? null,
        sentAddress: addresses[0] ?? null,
        functionCode: getBasicTablesCodec(route.protocol)?.readFunction ?? null,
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
  protected async executeCodecWrite(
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
        functionCode: getBasicTablesCodec(route.protocol)?.writeFunction ?? null,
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
  protected enqueueBroadcastWrite(
    buildFrame: () => Uint8Array,
    exchange: ExchangeMeta,
    meta: WriteRegistersMeta,
    isTransformCurrent: () => boolean,
  ): Promise<Result<WriteOutcome>> {
    return this.scheduler.enqueue(() => this.executeBroadcastWrite(buildFrame, exchange), {
      priority: meta.priority ?? "manual-write",
      cancelToken: meta.cancelToken,
      isCurrent: () => (exchange.codecIsCurrent?.() ?? this.isCodecCurrent()) && isTransformCurrent(),
    });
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
    if (stillAuthorized !== undefined && !stillAuthorized.ok) return stillAuthorized;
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
      this.emitExchangeLog(new Uint8Array(0), 1, startedAt, meta, "failure", writeResult.error.code, null);
      return fail(writeResult.error);
    }
    // 广播无应答：静默等待后结束；等待期间调度器保持串行，不会并发发下一帧。
    await new Promise<void>((resolve) => {
      this.options.clock.schedule(resolve, this.options.broadcastSettleMs ?? DEFAULT_BROADCAST_SETTLE_MS);
    });
    this.emitExchangeLog(new Uint8Array(0), 1, startedAt, meta, "success", null, null);
    return ok({ kind: "write-succeeded-no-verify" });
  }

  protected validateMaskedWrite(
    mask: number,
    quantity: number,
    unitAddress: number,
    codec: RegisteredCodec | null,
  ): Result<void> {
    if (isRtuBroadcast(this.options.config.protocol, unitAddress))
      return fail(broadcastReadNotAllowedError());
    const error = validateWordWriteMask(mask, quantity);
    if (error) return fail(error);
    if (!codec) {
      return fail(
        createMamepError({
          code: "DATA_WRITE_MASK_UNSUPPORTED",
          category: "validation",
          userMessageKey: "errors.invalidWriteMask",
          technicalMessage: "Masked writes require a protocol codec",
        }),
      );
    }
    return ok(undefined);
  }
}
