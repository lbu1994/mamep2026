import { withRowsPaused } from "@mamep2026/communication";
import { describe, expect, it } from "vitest";
import {
  createDefaultRtuProfile,
  RegisterAddress,
  ok,
  type DataType,
} from "@mamep2026/domain";
import {
  CommunicationSession,
  BatchReadCoordinator,
  type CommunicationLogEvent,
} from "@mamep2026/communication";
import {
  FakeTransport,
  ScriptedModbusRtuDevice,
  VirtualClock,
} from "@mamep2026/test-kit";
import { appendCrc } from "@mamep2026/protocol-modbus";
import { RegisterTableService } from "./table-service";

/** 注入式地址变换（测试模拟插件提供）。 */
const minusOneTransform = {
  id: "fixture.offset",
  protocol: "rtu",
  apply: (v: number) => ok(v - 1),
  validate: (v: number) => ok(v === 0 ? null : null),
};

function setup(addressAdjust: "off" | "on" = "off") {
  const clock = new VirtualClock();
  const transport = new FakeTransport();
  const device = new ScriptedModbusRtuDevice();
  transport.device = device;
  const profile = createDefaultRtuProfile();
  const logs: CommunicationLogEvent[] = [];
  const session = new CommunicationSession({
    transport,
    clock,
    config: profile,
    onLog: (e) => logs.push(e),
  });
  const service = new RegisterTableService({
    getSession: () => session,
    getAddressTransform: () =>
      addressAdjust === "on" ? minusOneTransform : null,
    clock,
  });
  return { clock, transport, device, session, service, logs, profile };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/** 分步推进虚拟时钟（每步间 flush microtask），让链式定时器（延迟→校验回读）逐个触发。 */
async function advanceVirtual(
  clock: VirtualClock,
  totalMs: number,
  step = 25,
): Promise<void> {
  for (let t = 0; t < totalMs; t += step) {
    clock.advance(step);
    await flush();
  }
}

function makeRow(address: number, dataType: DataType = "unsigned") {
  const row = RegisterTableService.createRow();
  const addr = RegisterAddress.create(address);
  if (addr.ok) row.addressValue = addr.value;
  row.dataType = dataType;
  row.cellText = "";
  return row;
}

describe("RegisterTableService", () => {
  it("rejects incompatible types and widths before sending any frame", async () => {
    const { session, service, transport } = setup();
    await session.connect();
    const bitRoute = { protocol: "modbus-basic-tables:coil", unitAddress: 1 };
    const word = makeRow(1, "hex");
    const bit = { ...makeRow(1, "bool"), cellText: "1" };
    expect(await service.readRow(word, bitRoute)).toMatchObject({
      ok: false,
      error: { code: "DATA_TYPE_TABLE_MISMATCH" },
    });
    expect(await service.writeRow(word, {}, bitRoute)).toMatchObject({
      ok: false,
      error: { code: "DATA_TYPE_TABLE_MISMATCH" },
    });
    expect(await service.readRow(bit)).toMatchObject({
      ok: false,
      error: { code: "DATA_TYPE_TABLE_MISMATCH" },
    });
    expect(
      await service.readRow({ ...bit, registerCount: 2 }, bitRoute),
    ).toMatchObject({
      ok: false,
      error: { code: "DATA_INVALID_REGISTER_COUNT" },
    });
    expect(transport.sentFrames).toHaveLength(0);
    await session.disconnect();
  });
  it.each([
    ["unix-timestamp", 2, "2023-11-14 22:13:20 UTC", [0x6553, 0xf100], "2023-11-14 22:13:20 UTC"],
    ["unix-timestamp", 4, "2023-11-14 22:13:20.123 UTC", [0, 0x18b, 0xcfe5, 0x687b], "2023-11-14 22:13:20.123 UTC"],
    ["unix-timestamp", 4, "18446744073709551615", [0xffff, 0xffff, 0xffff, 0xffff], "18446744073709551615"],
    ["float32", 2, "0.1", [0x3dcc, 0xcccd], "0.10000000149011612"],
    ["float64", 4, "-2.5", [0xc004, 0, 0, 0], "-2.5"],
  ] as const)("writes, verifies, batch-reads and logs %s words unchanged", async (type, count, text, words, expectedText) => {
    const { session, service, clock, logs, device } = setup();
    await session.connect();
    const row = { ...makeRow(100, type), registerCount: count, cellText: text };
    const write = service.writeRow(row, { writeVerify: { mode: "immediate", delayMs: null } });
    await advanceVirtual(clock, 300);
    expect(await write).toEqual(ok({ kind: "write-succeeded-verify-matched", readValues: [...words] }));
    expect(words.map((_, index) => device.getRegister(100 + index))).toEqual(words);
    const writeLog = logs.find((entry) => entry.direction === "request" && entry.functionCode === 0x10);
    expect(writeLog?.quantity).toBe(count);
    expect(Array.from(writeLog?.bytes.slice(7, 7 + count * 2) ?? [])).toEqual(words.flatMap((word) => [word >>> 8, word & 0xff]));
    const batch = new BatchReadCoordinator(session, clock).readAll([
      { key: row.rowId, sheetId: "float-sheet", address: 100, quantity: count },
    ], (event) => {
      expect(event.result).toEqual(ok([...words]));
      if (event.result.ok) {
        const applied = service.applyReadResult(row, event.result.value);
        expect(applied.ok && applied.value.cellText).toBe(expectedText);
        expect(applied.ok && applied.value.registerValues?.map((word) => word.value)).toEqual(words);
      }
    });
    await advanceVirtual(clock, 300);
    const summary = await batch.promise;
    expect(summary.ok && summary.value.successCount).toBe(1);
    expect(logs.some((entry) => entry.source === "batch-read" && entry.quantity === count)).toBe(true);
  });

  it("rejects float input and widths before sending, and rejects non-finite read results", async () => {
    const { session, service, transport, device } = setup();
    await session.connect();
    const row = { ...makeRow(100, "float32"), cellText: "1" };
    expect((await service.readRow(row)).ok).toBe(false);
    expect((await service.writeRow(row)).ok).toBe(false);
    expect((await service.writeRow({ ...row, registerCount: 2, cellText: "Infinity" })).ok).toBe(false);
    expect(transport.sentFrames).toHaveLength(0);
    device.setRegister(100, 0x7f80);
    const read = await service.readRow({ ...row, registerCount: 2 });
    expect(read.ok).toBe(false);
    expect(service.applyReadResult({ ...row, registerCount: 2 }, [0x7f80, 0]).ok).toBe(false);
    expect(row.cellText).toBe("1");
  });
  it("reads a row and applies the formatted result to the cell text", async () => {
    const { session, service } = setup();
    await session.connect();
    const row = makeRow(0x0001, "hex");
    row.cellText = "user-typing-draft";
    const result = await service.readRow(row);
    await flush();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const applied = service.applyReadResult(row, result.value);
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.value.cellText).toBe("0000");
      expect(applied.value.registerValues?.[0]?.value).toBe(0);
    }
  });

  it("does not change the cell text when a read fails", async () => {
    const { session, service, transport, clock } = setup();
    // 移除模拟设备应答：请求将超时失败。
    transport.device = null;
    await session.connect();
    const row = makeRow(0x0001);
    row.cellText = "keep-me";
    const promise = service.readRow(row);
    // 推进虚拟时钟触发超时（含一次重试）。
    for (let i = 0; i < 3; i++) {
      clock.advance(1500);
      await flush();
    }
    const result = await promise;
    expect(result.ok).toBe(false);
    expect(row.cellText).toBe("keep-me");
  });

  it("writes the parsed raw value via FC0x10", async () => {
    const { session, service, device } = setup();
    await session.connect();
    const row = makeRow(0x0002, "unsigned-0.1");
    row.cellText = "12.3";
    const result = await service.writeRow(row);
    await flush();
    expect(result.ok).toBe(true);
    expect(device.getRegister(0x0002)).toBe(123);
  });

  it("rejects invalid input before sending anything", async () => {
    const { session, service, transport } = setup();
    await session.connect();
    const row = makeRow(0x0002, "unsigned-0.1");
    row.cellText = "12.34"; // 超过 1 位小数
    const result = await service.writeRow(row);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DATA_TOO_MANY_DECIMALS");
    expect(transport.sentFrames).toHaveLength(0);
  });

  it("applies Address Adjust (-1) to the sent address and logs both addresses", async () => {
    const { session, service, transport, logs } = setup("on");
    await session.connect();
    const row = makeRow(0x0002);
    const result = await service.readRow(row);
    await flush();
    expect(result.ok).toBe(true);
    // 发送帧地址应为 0x0001。
    const frame = transport.sentFrames[0];
    expect(frame?.[2]).toBe(0x00);
    expect(frame?.[3]).toBe(0x01);
    const requestLog = logs.find((l) => l.direction === "request");
    expect(requestLog?.userAddress).toBe(0x0002);
    expect(requestLog?.sentAddress).toBe(0x0001);
  });

  it("fails reads when disconnected", async () => {
    const { service } = setup();
    const row = makeRow(0x0001);
    const result = await service.readRow(row);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CONNECTION_NOT_CONNECTED");
  });
});

describe("RegisterTableService 写后回读（2026-08-26）", () => {
  it("writeVerify immediate：写入后 FC03 回读一致 → verify-matched", async () => {
    const { session, service, clock } = setup();
    await session.connect();
    const row = makeRow(0x0002, "hex");
    row.cellText = "1234";
    const result = await service.writeRow(row, {
      writeVerify: { mode: "immediate", delayMs: null },
    });
    await flush();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        kind: "write-succeeded-verify-matched",
        readValues: [0x1234],
      });
    }
    void clock;
  });

  it("writeVerify OFF：仅写入、不回读 → no-verify", async () => {
    const { session, service } = setup();
    await session.connect();
    const row = makeRow(0x0002, "hex");
    row.cellText = "1234";
    const result = await service.writeRow(row, {
      writeVerify: { mode: "off", delayMs: null },
    });
    await flush();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ kind: "write-succeeded-no-verify" });
    }
  });

  it("writeVerify delayed 100：延迟后回读一致 → verify-matched", async () => {
    const { session, service, clock } = setup();
    await session.connect();
    const row = makeRow(0x0002, "hex");
    row.cellText = "1234";
    const promise = service.writeRow(row, {
      writeVerify: { mode: "delayed", delayMs: 100 },
    });
    await flush();
    // 延迟未满（<100ms）时回读不应发生。
    clock.advance(60);
    await flush();
    // 分步推进：延迟 100ms 期满 → 回读入队 → Rx Delay 50ms 期满 → 发送读帧。
    await advanceVirtual(clock, 200);
    const result = await promise;
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        kind: "write-succeeded-verify-matched",
        readValues: [0x1234],
      });
    }
  });

  it("设备写入未生效（写后回读值不一致）→ verify-mismatched", async () => {
    const { session, service, transport } = setup();
    await session.connect();
    // 自定义设备：FC10 只回 ack 不存储（写入不生效），FC03 返回预置值。
    const ignoring = new ScriptedModbusRtuDevice();
    ignoring.handleFrame = (frame: Uint8Array) => {
      const slave = frame[0] ?? 1;
      const functionCode = frame[1] ?? 0;
      const address = ((frame[2] ?? 0) << 8) | (frame[3] ?? 0);
      if (functionCode === 0x10) {
        return appendCrc(
          Uint8Array.from([
            slave,
            0x10,
            (address >> 8) & 0xff,
            address & 0xff,
            0x00,
            0x01,
          ]),
        );
      }
      if (functionCode === 0x03) {
        const value = ignoring.getRegister(address) ?? 0;
        return appendCrc(
          Uint8Array.from([
            slave,
            0x03,
            0x02,
            (value >> 8) & 0xff,
            value & 0xff,
          ]),
        );
      }
      return appendCrc(Uint8Array.from([slave, functionCode | 0x80, 0x01]));
    };
    ignoring.setRegister(0x0002, 0x5678);
    transport.device = ignoring;

    const row = makeRow(0x0002, "hex");
    row.cellText = "1234";
    const result = await service.writeRow(row, {
      writeVerify: { mode: "immediate", delayMs: null },
    });
    await flush();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        kind: "write-succeeded-verify-mismatched",
        expectedValues: [0x1234],
        readValues: [0x5678],
      });
    }
  });
});

describe("Device row communication", () => {
  it("encodes each byte once in a write and keeps HEX in wire order", async () => {
    const { session, service, transport } = setup();
    await session.connect();
    try {
      const row = makeRow(100);
      row.registerCount = 2;
      row.cellText = "305419896";
      row.definition = {
        id: "counter",
        byteOrder: "little",
        wordOrder: "low-first",
      };
      expect((await service.writeRow(row)).ok).toBe(true);
      expect(Array.from(transport.sentFrames[0] ?? []).slice(1, -2)).toEqual([
        16, 0, 100, 0, 2, 4, 0x78, 0x56, 0x34, 0x12,
      ]);
      expect(
        (
          await service.writeRow({
            ...row,
            dataType: "hex",
            cellText: "1234 5678",
          })
        ).ok,
      ).toBe(true);
      expect(Array.from(transport.sentFrames[1] ?? []).slice(7, -2)).toEqual([
        0x12, 0x34, 0x56, 0x78,
      ]);
    } finally {
      await session.disconnect();
    }
  });
  it("revokes queued writes and holds new work until the old request settles", async () => {
    const { session, service, transport } = setup();
    await session.connect();
    try {
      const row = makeRow(100);
      row.cellText = "10";
      row.definition = { id: "limit" };
      const first = service.readRow(makeRow(22));
      const queued = service.writeRow(row);
      const paused = withRowsPaused(new Set([row.rowId]), async () =>
        service.readRow(row),
      );
      expect((await first).ok).toBe(true);
      expect(await queued).toMatchObject({
        ok: false,
        error: { code: "CANCELLED" },
      });
      expect((await paused).ok).toBe(false);
      expect(transport.sentFrames).toHaveLength(1);
      expect((await service.readRow(row)).ok).toBe(true);
    } finally {
      await session.disconnect();
    }
  });
});
