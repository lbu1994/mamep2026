import { describe, expect, it, vi } from "vitest";
import {
  BasicTablesRtuCodec,
  createCodecRegistry,
} from "@mamep2026/communication";
import {
  createDefaultRtuProfile,
  createEmptyRow,
  RegisterAddress,
} from "@mamep2026/domain";
import { appendCrc } from "@mamep2026/protocol-modbus";
import { FakeTransport, VirtualClock } from "@mamep2026/test-kit";
import { RtuSessionHost } from "./rtu-session-host";

async function flush() {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
}

async function setup(type: "coil" | "discrete-input" | "input-register") {
  const clock = new VirtualClock();
  const transport = new FakeTransport();
  const events = {
    onLog: vi.fn(),
    onStateChange: vi.fn(),
    onPollResult: vi.fn(),
    onTraceSample: vi.fn(),
    onMessage: vi.fn(),
  };
  const host = new RtuSessionHost({ clock, events });
  const codecRegistry = createCodecRegistry();
  codecRegistry.register(new BasicTablesRtuCodec(type));
  const protocol = `modbus-basic-tables:${type}`;
  const profile = {
    ...createDefaultRtuProfile(),
    requestTimeoutMs: 100,
    retryCount: 0,
  };
  expect(
    (
      await host.connect({
        profile,
        transport,
        slaveAddress: 1,
        portLabel: null,
        protocol,
        codecRegistry,
      })
    ).ok,
  ).toBe(true);
  const row = createEmptyRow(type);
  const address = RegisterAddress.create(
    type === "coil" ? 0 : type === "discrete-input" ? 1 : 2,
  );
  if (!address.ok) throw new Error("Invalid fixture address.");
  row.addressValue = address.value;
  return { clock, transport, events, host, row };
}

describe("basic table flows moved from browser E2E", () => {
  it.each([
    ["coil", 1, 0, [1, 1, 1, 1], 1],
    ["discrete-input", 2, 1, [1, 2, 1, 1], 1],
    ["input-register", 4, 2, [1, 4, 2, 0x12, 0x34], 0x1234],
  ] as const)(
    "%s preserves request bytes, results, errors and cancellation",
    async (type, fc, address, response, value) => {
      const h = await setup(type);
      try {
        const read = h.host.readRow(h.row);
        await flush();
        expect(
          Array.from(h.transport.sentFrames[0]?.slice(0, 6) ?? []),
        ).toEqual([1, fc, 0, address, 0, 1]);
        h.transport.simulateData(appendCrc(Uint8Array.from(response)));
        expect(await read).toEqual({ ok: true, value });
        expect(h.events.onLog).toHaveBeenCalledWith(
          expect.objectContaining({
            direction: "request",
            bytes: h.transport.sentFrames[0],
          }),
        );
        expect(h.events.onLog).toHaveBeenCalledWith(
          expect.objectContaining({
            direction: "response",
            bytes: appendCrc(Uint8Array.from(response)),
          }),
        );

        const failed = h.host.readRow(h.row);
        await flush();
        h.transport.simulateData(appendCrc(Uint8Array.from([1, fc | 0x80, 2])));
        expect(await failed).toMatchObject({
          ok: false,
          error: { code: "MODBUS_EXCEPTION_02" },
        });

        const timeout = h.host.readRow(h.row);
        await flush();
        h.clock.advance(100);
        await flush();
        expect(await timeout).toMatchObject({
          ok: false,
          error: { code: "REQUEST_TIMEOUT" },
        });

        const batch = h.host.readAllRows(
          [
            { key: "first", sheetId: "sheet", address },
            { key: "second", sheetId: "sheet", address: address + 1 },
            { key: "empty", sheetId: "sheet", address: null },
          ],
          "cancel-basic",
        );
        await flush();
        const frameCount = h.transport.sentFrames.length;
        batch.cancel();
        h.transport.simulateData(appendCrc(Uint8Array.from(response)));
        expect(await batch.promise).toMatchObject({
          ok: true,
          value: { successCount: 1, cancelledCount: 1, skippedCount: 1 },
        });
        h.clock.advance(1000);
        await flush();
        expect(h.transport.sentFrames).toHaveLength(frameCount);
      } finally {
        await h.host.dispose();
      }
    },
  );

  it("writes coil zero with FC0F and verifies it with FC01", async () => {
    const h = await setup("coil");
    try {
      h.row.dataType = "bool";
      h.row.cellText = "0";
      const write = h.host.writeRow(h.row, {
        writeVerify: { mode: "immediate", delayMs: null },
      });
      await flush();
      expect(Array.from(h.transport.sentFrames[0]?.slice(0, 8) ?? [])).toEqual([
        1, 15, 0, 0, 0, 1, 1, 0,
      ]);
      h.transport.simulateData(appendCrc(Uint8Array.from([1, 15, 0, 0, 0, 1])));
      await flush();
      expect(Array.from(h.transport.sentFrames[1]?.slice(0, 6) ?? [])).toEqual([
        1, 1, 0, 0, 0, 1,
      ]);
      h.transport.simulateData(appendCrc(Uint8Array.from([1, 1, 1, 0])));
      expect(await write).toEqual({
        ok: true,
        value: { kind: "write-succeeded-verify-matched", readValues: [0] },
      });
    } finally {
      await h.host.dispose();
    }
  });
});
