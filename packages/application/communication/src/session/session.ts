/**
 * 通信会话。
 * - 单连接单队列：所有请求经 RequestScheduler 串行执行；
 * - 超时从完整请求发送后开始；重试按 retryCount 语义（额外尝试次数）；
 * - RTU 响应按期望长度分帧；迟到响应被丢弃并记录。
 */
import { validDevicePdu, type DeviceTransferRequest, type DeviceTransferReply } from "@mamep2026/domain";
import { devicePduFrame, devicePduParser } from "../codec/device-pdu";
import { snapshotRequestRoute, type Result } from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";
import { FUNCTION_WRITE_MULTIPLE, MAX_READ_QUANTITY, MAX_WRITE_QUANTITY } from "@mamep2026/protocol-modbus";
import type { CodecDecodedResponse, CodecWriteEntry, RegisteredCodec } from "../codec/codec";
import { getBasicTablesCodec } from "../codec/basic-tables-codec";
import { broadcastReadNotAllowedError, isRtuBroadcast } from "./broadcast";
import {
  type WriteOutcome,
  type ReadRegistersMeta,
  type ReadRequestContext,
  type WriteRegistersMeta,
  type ResolvedRequestRoute,
} from "./session-types";
import {
  cancelledError,
  notConnectedError,
  codecRequiredError,
  quantityOutOfRangeError,
  modbusExceptionError,
  unexpectedResponseKindError,
} from "./session-errors";
import { RegisterOperations } from "./register-operations";
export {
  type WriteOutcome,
  type ReadRegistersMeta,
  type ReadRequestContext,
  type WriteRegistersMeta,
  type SessionProtocol,
  type SessionOptions,
} from "./session-types";

export class CommunicationSession extends RegisterOperations {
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
      return this.reserveDevice(request, authorize);
    }
    const current = this.deviceTransfer;
    if (current === null || current.pluginId !== request.pluginId || current.token !== request.token)
      return fail(cancelledError("Transfer token is no longer valid."));
    if (request.action === "close") {
      this.releaseDeviceTransfer(request.pluginId);
      return ok({});
    }
    if (current.busy || this.options.clock.now() >= current.deadline)
      return fail(cancelledError("Transfer is busy or expired."));
    const parsed = { data: request.request };
    if (!validDevicePdu(request.request)) return fail(cancelledError("Invalid PDU request."));
    current.busy = true;
    current.timer.cancel();
    current.timer = this.options.clock.schedule(() => this.releaseDeviceTransfer(request.pluginId), 30_000);
    const tcp = this.options.config.protocol === "tcp";
    const transaction = this.allocateTransactionId();
    try {
      const result = await this.scheduler.enqueue(
        () =>
          this.executeExchange<CodecDecodedResponse>(
            () => ({
              frame: devicePduFrame(parsed.data, current.unit, tcp, transaction),
              expect: {
                protocolId: tcp ? "tcp" : "rtu",
                kind: "read",
                request: { slaveAddress: current.unit, addresses: [] },
              },
              parser: devicePduParser(parsed.data, current.unit, tcp, transaction),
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
      if (result.value.kind === "exception") return fail(modbusExceptionError(result.value.exceptionCode));
      return result.value.kind === "read"
        ? ok({ pdu: result.value.values })
        : fail(cancelledError("Unexpected response."));
    } finally {
      current.busy = false;
    }
  }

  private reserveDevice(
    request: Extract<DeviceTransferRequest, { action: "open" }>,
    authorize: () => Result<void>,
  ): Result<DeviceTransferReply> {
    if (this.deviceTransfer !== null) return fail(cancelledError("Device is already reserved."));
    const token = `${Date.now()}-${++this.transferSequence}-${Math.random().toString(36).slice(2)}`;
    if (!this.scheduler.reserve(token)) return fail(cancelledError("Device is busy."));
    this.deviceTransfer = {
      authorize,
      pluginId: request.pluginId,
      token,
      unit: request.unitAddress,
      busy: false,
      deadline: this.options.clock.now() + 15 * 60_000,
      timer: this.options.clock.schedule(() => this.releaseDeviceTransfer(request.pluginId), 30_000),
    };
    for (const listener of this.transferListeners) listener(true);
    return ok({ token });
  }

  readRegister(sentAddress: number, meta: ReadRegistersMeta): Promise<Result<number>> {
    return this.readRegisters(sentAddress, 1, meta).then((result) =>
      this.codecResult(result.ok ? ok(result.value[0] ?? 0) : result),
    );
  }

  /** 多寄存器读取：一次 FC03 读 quantity 个连续寄存器。codec 路径映射为连续地址列表。 */
  readRegisters(sentAddress: number, quantity: number, meta: ReadRegistersMeta): Promise<Result<number[]>> {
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
    const basicCodec = this.protocol === "tcp" ? getBasicTablesCodec(route.value.protocol) : undefined;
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
        ? () => this.executeCodecRead(request.addresses, request.meta, route.value)
        : () => this.executeRead(request.addresses[0] ?? sentAddress, quantity, request.meta, route.value);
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
   * 一次请求可读任意不连续寄存器（数量上限由具体 codec 声明）。
   */
  readRegistersAt(addresses: number[], meta: ReadRegistersMeta): Promise<Result<number[]>> {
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
      return Promise.resolve(fail(quantityOutOfRangeError("read", addresses.length)));
    }
    const prepared = this.prepareAddresses(addresses, meta, route.value);
    if (!prepared.ok) return Promise.resolve(prepared);
    const request = prepared.value;
    if (isRtuBroadcast(this.options.config.protocol, route.value.unitAddress)) {
      return Promise.resolve(fail(broadcastReadNotAllowedError()));
    }
    return this.scheduler
      .enqueue(() => this.executeCodecRead(request.addresses, request.meta, route.value), {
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

  writeRegister(
    sentAddress: number,
    rawValue: number,
    meta: WriteRegistersMeta,
  ): Promise<Result<WriteOutcome>> {
    return this.writeRegisters(sentAddress, [rawValue], meta);
  }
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
    // TCP 承载的基础表路由（含插件 codec 固定会话）在发送前做只读/范围校验。
    const basicCodec =
      this.options.config.protocol === "tcp" ? getBasicTablesCodec(route.value.protocol) : undefined;
    if (basicCodec !== undefined) {
      const valid = basicCodec.validateWrite(sentAddress, values);
      if (!valid.ok) return Promise.resolve(valid);
    } else if (values.length < 1 || values.length > (codec?.maxWrite ?? MAX_WRITE_QUANTITY)) {
      return Promise.resolve(fail(quantityOutOfRangeError("write", values.length)));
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
      const validation = this.validateMaskedWrite(mask, values.length, route.value.unitAddress, codec);
      if (!validation.ok) return Promise.resolve(validation);
    }
    if (isRtuBroadcast(this.options.config.protocol, route.value.unitAddress)) {
      return this.writeBroadcast(request, route.value, writeValues, sentAddress, codec, meta);
    }
    const run =
      codec !== null
        ? async () => {
            let writeMeta = request.meta;
            if (mask !== undefined) {
              writeMeta = {
                ...request.meta,
                beforeSend: () =>
                  this.connectionId !== connectionId || meta.cancelToken?.cancelled
                    ? fail(cancelledError("partial-write-cancelled"))
                    : (request.meta.beforeSend?.() ?? ok(undefined)),
              };
              const current = await this.executeCodecRead(request.addresses, writeMeta, route.value);
              if (!current.ok) return current;
              const word = current.value[0];
              if (
                current.value.length !== 1 ||
                word === undefined ||
                !Number.isInteger(word) ||
                word < 0 ||
                word > 0xffff
              )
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
            this.executeWrite(request.addresses[0] ?? sentAddress, writeValues, request.meta, route.value);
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

  private writeBroadcast(
    request: { addresses: number[]; meta: WriteRegistersMeta; isCurrent: () => boolean },
    route: ResolvedRequestRoute,
    writeValues: number[],
    sentAddress: number,
    codec: RegisteredCodec | null,
    meta: WriteRegistersMeta,
  ): Promise<Result<WriteOutcome>> {
    const broadcastEntries = writeValues.map((value, index) => ({
      address: request.addresses[index] ?? sentAddress,
      value,
    }));
    return this.enqueueBroadcastWrite(
      codec !== null
        ? () => this.buildCodecWriteAttempt(codec, broadcastEntries, route).frame
        : () => this.buildWriteAttempt(request.addresses[0] ?? sentAddress, writeValues, route).frame,
      {
        source: request.meta.source,
        protocol: route.protocol,
        unitAddress: route.unitAddress,
        userAddress: request.meta.userAddress ?? null,
        sentAddress: request.addresses[0] ?? sentAddress,
        functionCode:
          getBasicTablesCodec(route.protocol)?.writeFunction ??
          (codec === null ? FUNCTION_WRITE_MULTIPLE : null),
        quantity: writeValues.length,
        pluginId: request.meta.pluginId ?? route.lease?.pluginId ?? this.codecPluginId,
        codecIsCurrent: route.codecIsCurrent,
        beforeSend: request.meta.beforeSend,
      },
      meta,
      request.isCurrent,
    ).then((result) =>
      request.isCurrent()
        ? this.codecResult(result, route)
        : fail(cancelledError("address-transform-revoked")),
    );
  }

  /**
   * codec 路径：按（地址, 值）列表非连续写入。内置 rtu/tcp 不支持，返回能力错误。
   * 一次请求可写任意不连续寄存器（数量上限由具体 codec 声明）。
   */
  writeRegistersAt(entries: CodecWriteEntry[], meta: WriteRegistersMeta): Promise<Result<WriteOutcome>> {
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
      return Promise.resolve(fail(quantityOutOfRangeError("write", entries.length)));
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
      .enqueue(() => this.executeCodecWrite(mapped, request.meta, route.value), {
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
}
