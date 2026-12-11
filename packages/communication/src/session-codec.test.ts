import { describe, expect, it, vi } from "vitest";
import { appendCrc } from "@mamep2026/protocol-modbus";
import {
  createDefaultRtuProfile,
  createDefaultTcpProfile,
  createMamepError,
  fail,
  ok,
  type MamepError,
  type Result,
} from "@mamep2026/domain";
import {
  createCodecRegistry,
  type CodecDecodedResponse,
  type CodecExpect,
  type CodecReadRequest,
  type CodecWriteRequest,
  type FrameParser,
  type FullFrameCodec,
} from "./codec";
import { CommunicationSession } from "./session";
import type { CommunicationLogEvent } from "./log-event";
import { FakeTransport } from "./testing/fake-transport";
import { ManualClock, advanceUntil } from "./testing/manual-clock";

/**
 * 极简 MEMOBUS 形状的 fake codec（FC 0x67 + 子功能 010D/010E）：
 * 用于验证会话 codec 注入路径（编解码细节由 protocol-memobus 包专项覆盖）。
 */
class FakeMemobusCodec implements FullFrameCodec {
  readonly transport = "rtu";
  readonly protocolId = "yaskawa-memobus";
  readonly maxRead = 120;
  readonly maxWrite = 60;

  encodeRead(req: CodecReadRequest): Uint8Array {
    const count = req.addresses.length;
    const body = Uint8Array.from([
      req.slaveAddress & 0xff,
      0x67,
      0x01,
      0x0d,
      (count >> 8) & 0xff,
      count & 0xff,
      ...req.addresses.flatMap((a) => [(a >> 8) & 0xff, a & 0xff]),
    ]);
    return appendCrc(body);
  }

  encodeWrite(req: CodecWriteRequest): Uint8Array {
    const count = req.entries.length;
    const body = Uint8Array.from([
      req.slaveAddress & 0xff,
      0x67,
      0x01,
      0x0e,
      (count >> 8) & 0xff,
      count & 0xff,
      0x00,
      (count * 2) & 0xff,
      ...req.entries.flatMap((e) => [
        (e.address >> 8) & 0xff,
        e.address & 0xff,
        (e.value >> 8) & 0xff,
        e.value & 0xff,
      ]),
    ]);
    return appendCrc(body);
  }

  decodeResponse(
    frame: Uint8Array,
    expect: CodecExpect,
  ): Result<CodecDecodedResponse> {
    const slave = frame[0] ?? 0;
    const fn = frame[1] ?? 0;
    if (fn === (0x67 | 0x80)) {
      return ok({ kind: "exception", exceptionCode: frame[2] ?? 0 });
    }
    if (slave !== expect.request.slaveAddress || fn !== 0x67) {
      return fail(
        createMamepError({
          code: "FAKE_MISMATCH",
          category: "protocol",
          severity: "error",
          retryable: false,
          userMessageKey: "errors.internal",
          technicalMessage: "fake mismatch",
        }),
      );
    }
    if (expect.kind === "read") {
      const count = expect.request.addresses.length;
      const values: number[] = [];
      for (let i = 0; i < count; i++) {
        const hi = frame[6 + i * 2] ?? 0;
        const lo = frame[7 + i * 2] ?? 0;
        values.push((hi << 8) | lo);
      }
      return ok({ kind: "read", values });
    }
    return ok({ kind: "write" });
  }

  parserFactory(expect: CodecExpect): FrameParser {
    const normal =
      expect.kind === "read" ? 8 + expect.request.addresses.length * 2 : 8;
    let buffer: number[] = [];
    // 箭头函数闭包捕获 this（codec），避免 this 别名（no-this-alias）。
    const tryParse = ():
      | { done: false }
      | {
          done: true;
          outcome: Result<CodecDecodedResponse>;
          frame: Uint8Array;
        } => {
      while (true) {
        if (buffer.length < 5) return { done: false };
        const fn = buffer[1] ?? -1;
        const len = fn === 0x67 ? normal : fn === 0xe7 ? 5 : -1;
        if (len === -1 || buffer.length < len) return { done: false };
        const frame = Uint8Array.from(buffer.slice(0, len));
        buffer = buffer.slice(len);
        return {
          done: true,
          outcome: this.decodeResponse(frame, expect),
          frame,
        };
      }
    };
    return {
      push(chunk: Uint8Array) {
        for (const byte of chunk) buffer.push(byte);
        return tryParse();
      },
    };
  }

  expectedLength(_kind: "read" | "write", expect: CodecExpect) {
    // 帧长以 expect.kind 为准（接口保留 kind 形参以对齐 FullFrameCodec 签名）。
    return expect.kind === "read"
      ? { normal: 8 + expect.request.addresses.length * 2, exception: 5 }
      : { normal: 8, exception: 5 };
  }

  mapException(exceptionCode: number): MamepError {
    return createMamepError({
      code: `MEMOBUS_EXCEPTION_${exceptionCode.toString(16).toUpperCase().padStart(2, "0")}`,
      category: "modbus-exception",
      severity: "warning",
      retryable: false,
      userMessageKey: "errors.modbusException",
      technicalMessage: `memobus exception code ${exceptionCode}`,
    });
  }
}

function makeCodecSession(opts?: {
  retryCount?: number;
  onLog?: (e: CommunicationLogEvent) => void;
}) {
  const clock = new ManualClock();
  const transport = new FakeTransport();
  const registry = createCodecRegistry();
  const scope = registry.createScope("vendor");
  const codec = new FakeMemobusCodec();
  const config = createDefaultRtuProfile();
  if (opts?.retryCount !== undefined) config.retryCount = opts.retryCount;
  scope.register(codec);
  const session = new CommunicationSession({
    transport,
    clock,
    config,
    protocol: "yaskawa-memobus",
    codecRegistry: registry,
    ...(opts?.onLog !== undefined ? { onLog: opts.onLog } : {}),
  });
  return { clock, transport, session, registry, scope, codec };
}

function makeRtuSession() {
  const clock = new ManualClock();
  const transport = new FakeTransport();
  const session = new CommunicationSession({
    transport,
    clock,
    config: createDefaultRtuProfile(),
  });
  return { clock, transport, session };
}

/** 模拟 codec 读响应：slave + 67 + 010D + byteCount + values + crc。 */
function readResponse(slave: number, values: number[]): Uint8Array {
  return appendCrc(
    Uint8Array.from([
      slave,
      0x67,
      0x01,
      0x0d,
      0x00,
      values.length * 2,
      ...values.flatMap((v) => [(v >> 8) & 0xff, v & 0xff]),
    ]),
  );
}

/** 模拟 codec 写响应：slave + 67 + 010E + count + crc。 */
function writeResponse(slave: number, count: number): Uint8Array {
  return appendCrc(Uint8Array.from([slave, 0x67, 0x01, 0x0e, 0x00, count]));
}

function exceptionResponse(slave: number, code: number): Uint8Array {
  return appendCrc(Uint8Array.from([slave, 0x67 | 0x80, code]));
}

describe("CommunicationSession codec path (ADR-040)", () => {
  it("serves connection-level and basic table routes on a plugin session", async () => {
    const { session, transport, clock } = makeCodecSession();
    await session.connect();
    try {
      for (const protocol of [
        "rtu",
        "modbus-basic-tables:coil",
        "modbus-basic-tables:discrete-input",
        "modbus-basic-tables:input-register",
      ]) {
        expect(session.supportsProtocol(protocol)).toBe(true);
      }

      // 连接级路由：固定插件会话仍按标准 Modbus FC03 读取。
      const read = session.readRegister(0x0024, {
        source: "manual-read",
        route: { unitAddress: 1, protocol: "rtu" },
      });
      await advanceUntil(clock, () => transport.sentFrames.length === 1);
      expect(Array.from(transport.sentFrames[0]!.slice(0, 6))).toEqual([
        1, 0x03, 0x00, 0x24, 0x00, 0x01,
      ]);
      transport.simulateData(
        appendCrc(Uint8Array.from([1, 0x03, 2, 0x00, 0x2a])),
      );
      expect(await read).toMatchObject({ ok: true, value: 0x2a });

      // 基础表路由：会话使用基础表 codec（线圈写为 FC0F），而不是插件 codec。
      const write = session.writeRegisters(0, [1], {
        source: "manual-write",
        route: { unitAddress: 1, protocol: "modbus-basic-tables:coil" },
      });
      await advanceUntil(clock, () => transport.sentFrames.length === 2);
      expect(Array.from(transport.sentFrames[1]!.slice(0, 8))).toEqual([
        1, 0x0f, 0x00, 0x00, 0x00, 0x01, 0x01, 0x01,
      ]);
      transport.simulateData(
        appendCrc(Uint8Array.from([1, 0x0f, 0x00, 0x00, 0x00, 0x01])),
      );
      expect((await write).ok).toBe(true);

      // 未知协议仍拒绝，且不发送帧。
      expect(session.supportsProtocol("unknown-protocol")).toBe(false);
      expect(
        await session.readRegister(0x0024, {
          source: "manual-read",
          route: { unitAddress: 1, protocol: "unknown-protocol" },
        }),
      ).toMatchObject({
        ok: false,
        error: { code: "REQUEST_ROUTE_PROTOCOL_MISMATCH" },
      });
      expect(transport.sentFrames).toHaveLength(2);
    } finally {
      await session.disconnect();
    }
  });

  it("updates only the selected bits for an arbitrary single-word mask", async () => {
    const { session, transport, clock } = makeCodecSession();
    await session.connect();
    try {
      const pending = session.writeRegisters(2, [0xff01], { source: "manual-write", wordMask: 1 });
      await advanceUntil(clock, () => transport.sentFrames.length === 1);
      transport.simulateData(readResponse(1, [0xa5a0]));
      await advanceUntil(clock, () => transport.sentFrames.length === 2);
      expect(Array.from(transport.sentFrames[1]!.slice(8, 12))).toEqual([0, 2, 0xa5, 0xa1]);
      transport.simulateData(writeResponse(1, 1));
      expect((await pending).ok).toBe(true);
    } finally {
      await session.disconnect();
    }
  });

  it("readRegistersAt sends a codec frame and decodes the response values", async () => {
    const { session, transport, clock } = makeCodecSession();
    await session.connect();

    const promise = session.readRegistersAt([0x0024, 0x0028], {
      source: "manual-read",
    });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    // 帧头：slave + 67 + 010D + 个数(2) + 地址列表。
    expect(Array.from(transport.sentFrames[0] ?? []).slice(0, 10)).toEqual([
      0x01, 0x67, 0x01, 0x0d, 0x00, 0x02, 0x00, 0x24, 0x00, 0x28,
    ]);

    transport.simulateData(readResponse(1, [0x1770, 0x03e8]));
    const result = await promise;
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual([0x1770, 0x03e8]);
  });

  it("writeRegistersAt sends a codec write frame and returns write-succeeded-no-verify", async () => {
    const { session, transport, clock } = makeCodecSession();
    await session.connect();

    const promise = session.writeRegistersAt(
      [
        { address: 0x0002, value: 0x1770 },
        { address: 0x0004, value: 0x05dc },
      ],
      { source: "manual-write" },
    );
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    const frame = transport.sentFrames[0] ?? new Uint8Array();
    // 帧头：slave + 67 + 010E + 个数 + 字节数（=个数×2）。
    expect(Array.from(frame.slice(0, 8))).toEqual([
      0x01, 0x67, 0x01, 0x0e, 0x00, 0x02, 0x00, 0x04,
    ]);
    // 数据区：地址/值成对。
    expect(Array.from(frame.slice(8, 16))).toEqual([
      0x00, 0x02, 0x17, 0x70, 0x00, 0x04, 0x05, 0xdc,
    ]);

    transport.simulateData(writeResponse(1, 2));
    const result = await promise;
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.kind).toBe("write-succeeded-no-verify");
  });

  it("rejects readRegistersAt on a built-in rtu session with CODEC_REQUIRED", async () => {
    const { session } = makeRtuSession();
    await session.connect();
    const result = await session.readRegistersAt([0x0001], {
      source: "manual-read",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CODEC_REQUIRED");
  });

  it("throws CODEC_NOT_FOUND for an unknown codecId at construction", () => {
    const clock = new ManualClock();
    const transport = new FakeTransport();
    // createMamepError 返回普通对象（非 Error 实例）：捕获后断言 code。
    let thrown: unknown = null;
    try {
      new CommunicationSession({
        transport,
        clock,
        config: createDefaultRtuProfile(),
        protocol: "no-such-codec",
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).not.toBeNull();
    expect((thrown as { code?: string }).code).toBe("CODEC_NOT_FOUND");
  });

  it("maps a codec exception via codec.mapException", async () => {
    const { session, transport, clock } = makeCodecSession();
    await session.connect();

    const promise = session.readRegistersAt([0x0900], {
      source: "manual-read",
    });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    transport.simulateData(exceptionResponse(1, 0x02));
    const result = await promise;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("MEMOBUS_EXCEPTION_02");
      expect(result.error.category).toBe("modbus-exception");
    }
  });

  it("enforces the codec read quantity upper bound (maxRead)", async () => {
    const { session } = makeCodecSession();
    await session.connect();
    const addresses = Array.from({ length: 121 }, (_, i) => i);
    const result = await session.readRegistersAt(addresses, {
      source: "manual-read",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("QUANTITY_OUT_OF_RANGE");
  });

  it("routes contiguous readRegisters through the codec when protocol is a codecId", async () => {
    const { session, transport, clock } = makeCodecSession();
    await session.connect();

    const promise = session.readRegisters(0x0100, 2, {
      source: "manual-read",
    });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    // 连续 2 个：地址 0x0100、0x0101。
    expect(Array.from(transport.sentFrames[0] ?? []).slice(6, 10)).toEqual([
      0x01, 0x00, 0x01, 0x01,
    ]);
    transport.simulateData(readResponse(1, [0x0001, 0x0002]));
    const result = await promise;
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual([0x0001, 0x0002]);
  });

  it("records the codecId in emitted log protocol fields", async () => {
    const logs: CommunicationLogEvent[] = [];
    const { session, transport, clock } = makeCodecSession({
      onLog: (e) => logs.push(e),
    });
    await session.connect();

    const promise = session.readRegistersAt([0x0024], {
      source: "manual-read",
    });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    transport.simulateData(readResponse(1, [0x1234]));
    await promise;

    const requestLog = logs.find((e) => e.direction === "request");
    expect(requestLog?.protocol).toBe("yaskawa-memobus");
    const responseLog = logs.find((e) => e.direction === "response");
    expect(responseLog?.protocol).toBe("yaskawa-memobus");
  });

  it("times out on the codec path when no response arrives (retries then fails)", async () => {
    const { session, transport, clock } = makeCodecSession({ retryCount: 1 });
    await session.connect();

    const promise = session.readRegistersAt([0x0024], {
      source: "manual-read",
    });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    // 显式允许一次重试，两次尝试均超时。
    // advanceUntil 步进 + flush microtask，让重试链路能注册下一次超时定时器。
    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await advanceUntil(clock, () => settled, 100, 80);
    expect(transport.sentFrames).toHaveLength(2);
    const result = await promise;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("REQUEST_TIMEOUT");
  });
});

describe("codec generation revocation", () => {
  it("rejects an RTU codec on a shared TCP connection before sending", async () => {
    const transport = new FakeTransport();
    const registry = createCodecRegistry();
    const codec = new FakeMemobusCodec();
    registry.createScope("vendor").register(codec);
    const session = new CommunicationSession({
      transport,
      clock: new ManualClock(),
      config: createDefaultTcpProfile(),
      protocol: "tcp",
      codecRegistry: registry,
    });
    await session.connect();
    const route = { protocol: codec.protocolId, unitAddress: 1 };
    expect(session.supportsProtocol(route.protocol)).toBe(false);
    expect(await session.readRegistersAt([1000], { source: "manual-read", route })).toMatchObject({
      ok: false,
      error: { code: "REQUEST_ROUTE_PROTOCOL_MISMATCH" },
    });
    expect(transport.sentFrames).toHaveLength(0);
    await session.disconnect();
  });

  it("shares a live RTU port while keeping queued and in-flight reads bound to their original registration", async () => {
    const clock = new ManualClock();
    const transport = new FakeTransport();
    const registry = createCodecRegistry();
    const session = new CommunicationSession({
      transport,
      clock,
      config: createDefaultRtuProfile(),
      codecRegistry: registry,
    });
    const codec = new FakeMemobusCodec();
    const route = { protocol: codec.protocolId, unitAddress: 1 };
    const read = () =>
      session.readRegistersAt([1000], { source: "manual-read", route });
    await session.connect();
    expect((await read()).ok).toBe(false);
    expect(transport.sentFrames).toHaveLength(0);
    const original = registry.createScope("vendor");
    original.register(codec);
    const first = read();
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    const queued = read();
    const parse = vi.spyOn(codec, "decodeResponse");
    original.dispose();
    registry.createScope("vendor").register(new FakeMemobusCodec());
    session.reconcilePluginContributions();
    expect(await queued).toMatchObject({
      ok: false,
      error: { code: "CANCELLED" },
    });
    transport.simulateData(readResponse(1, [22]));
    let finished = false;
    void first.then(() => {
      finished = true;
    });
    await advanceUntil(clock, () => finished);
    expect(await first).toMatchObject({
      ok: false,
      error: { code: "CANCELLED" },
    });
    expect(parse).not.toHaveBeenCalled();
    expect(transport.sentFrames).toHaveLength(1);
    const replacement = read();
    await advanceUntil(clock, () => transport.sentFrames.length === 2);
    transport.simulateData(readResponse(1, [33]));
    expect(await replacement).toEqual(ok([33]));
    expect(session.getState()).toBe("connected");
    await session.disconnect();
  });

  it("allows a new session to use a reinstalled codec while the old session stays revoked", async () => {
    const { session, scope, registry, codec } = makeCodecSession();
    await session.connect();
    scope.dispose();
    registry.createScope("vendor").register(codec);
    const clock = new ManualClock();
    const transport = new FakeTransport();
    const replacement = new CommunicationSession({
      transport,
      clock,
      config: createDefaultRtuProfile(),
      protocol: codec.protocolId,
      codecRegistry: registry,
    });
    await replacement.connect();
    const pending = replacement.readRegistersAt([1], { source: "manual-read" });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    transport.simulateData(readResponse(1, [77]));
    expect(await pending).toEqual(ok([77]));
    expect(
      await session.readRegister(1, { source: "manual-read" }),
    ).toMatchObject({ ok: false, error: { code: "CANCELLED" } });
    await session.disconnect();
    await replacement.disconnect();
  });

  it.each(["read", "write"] as const)(
    "drains an in-flight %s, drops its result and refuses queued work",
    async (operation) => {
      const { session, transport, clock, scope, registry, codec } =
        makeCodecSession();
      const parse = vi.spyOn(codec, "decodeResponse");
      await session.connect();
      const first =
        operation === "read"
          ? session.readRegistersAt([1], { source: "manual-read" })
          : session.writeRegistersAt([{ address: 1, value: 2 }], {
              source: "manual-write",
            });
      await advanceUntil(clock, () => transport.sentFrames.length === 1);
      const queued = session.readRegisters(2, 1, { source: "manual-read" });
      scope.dispose();
      registry.createScope("vendor").register(codec);
      transport.simulateData(
        operation === "read" ? readResponse(1, [55]) : writeResponse(1, 1),
      );
      let finished = false;
      void first.then(() => {
        finished = true;
      });
      await advanceUntil(clock, () => finished, 100);
      expect(await first).toMatchObject({
        ok: false,
        error: { code: "CANCELLED", technicalMessage: "codec-revoked" },
      });
      expect(await queued).toMatchObject({
        ok: false,
        error: { code: "CANCELLED" },
      });
      expect(parse).not.toHaveBeenCalled();
      expect(transport.sentFrames).toHaveLength(1);
      for (const result of await Promise.all([
        session.readRegisters(1, 1, { source: "manual-read" }),
        session.readRegistersAt([1], { source: "manual-read" }),
        session.writeRegisters(1, [2], { source: "manual-write" }),
        session.writeRegistersAt([{ address: 1, value: 2 }], {
          source: "manual-write",
        }),
      ]))
        expect(result).toMatchObject({
          ok: false,
          error: { code: "CANCELLED" },
        });
      expect(transport.sentFrames).toHaveLength(1);
      await session.disconnect();
    },
  );

  it("drops a response completed just before revocation", async () => {
    const { session, transport, clock, scope } = makeCodecSession();
    await session.connect();
    const pending = session.readRegistersAt([1], { source: "manual-read" });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    transport.simulateData(readResponse(1, [55]));
    scope.dispose();
    expect(await pending).toMatchObject({
      ok: false,
      error: { code: "CANCELLED" },
    });
    await session.disconnect();
  });

  it("rechecks the lease after request log callbacks before sending", async () => {
    const { session, transport, scope } = makeCodecSession({
      onLog: (event) => {
        if (event.direction === "request") scope.dispose();
      },
    });
    await session.connect();
    expect(
      await session.readRegistersAt([1], { source: "manual-read" }),
    ).toMatchObject({ ok: false, error: { code: "CANCELLED" } });
    expect(transport.sentFrames).toHaveLength(0);
    await session.disconnect();
  });
});
