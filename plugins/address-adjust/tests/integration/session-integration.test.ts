import { describe, expect, it, vi } from "vitest";
import { RtuSessionHost } from "@mamep2026/application";
import {
  createDefaultRtuProfile,
  createEmptyRow,
  RegisterAddress,
  ok,
} from "@mamep2026/domain";
import { runtimeFromLocalEntry } from "@mamep2026/plugin-api/host";
import { appendCrc } from "@mamep2026/protocol-modbus";
import { FakeTransport, VirtualClock } from "@mamep2026/test-kit";
import { createPluginTestHarness } from "@mamep2026/test-kit/plugin";
import * as entry from "../../src/plugin";

describe("Address Adjust through the unified session", () => {
  it("keeps routes independent and sends user address 1 as 0 only when enabled", async () => {
    const fixture = createPluginTestHarness();
    const clock = new VirtualClock();
    const transport = new FakeTransport();
    const onLog = vi.fn();
    const session = new RtuSessionHost({
      clock,
      events: {
        onLog,
        onStateChange: vi.fn(),
        onPollResult: vi.fn(),
        onTraceSample: vi.fn(),
        onMessage: vi.fn(),
      },
      resolveAddressTransform: (id) => fixture.transforms.get(id) ?? null,
    });
    const row = (address: number) => {
      const result = createEmptyRow();
      const parsed = RegisterAddress.create(address);
      if (!parsed.ok) throw new Error("Invalid test address");
      result.addressValue = parsed.value;
      return result;
    };
    const untilSent = async (count: number) => {
      for (
        let step = 0;
        step < 100 && transport.sentFrames.length < count;
        step++
      ) {
        clock.advance(1);
        await Promise.resolve();
        await Promise.resolve();
      }
      expect(transport.sentFrames).toHaveLength(count);
    };
    try {
      expect(
        fixture.registry.register(entry.manifest, {
          source: "installed",
          runtime: runtimeFromLocalEntry(entry),
          executionMode: "same-process",
        }).ok,
      ).toBe(true);
      expect(
        (
          await session.connect({
            transport,
            profile: {
              ...createDefaultRtuProfile(),
              requestTimeoutMs: 100,
              retryCount: 0,
            },
            slaveAddress: 1,
            portLabel: "Fake RTU",
          })
        ).ok,
      ).toBe(true);
      for (const [index, enabled] of [true, false, true].entries()) {
        session.setAddressTransform({
          transformId: "address-adjust:subtract-one",
          enabled,
        });
        const read = session.readRow(row(1));
        await untilSent(index + 1);
        expect(transport.sentFrames[index]).toEqual(
          appendCrc(Uint8Array.from([1, 3, 0, enabled ? 0 : 1, 0, 1])),
        );
        transport.simulateData(appendCrc(Uint8Array.from([1, 3, 2, 0, 42])));
        expect(await read).toEqual(ok(42));
        expect(onLog).toHaveBeenCalledWith(
          expect.objectContaining({
            direction: "request",
            userAddress: 1,
            sentAddress: enabled ? 0 : 1,
            bytes: transport.sentFrames[index],
          }),
        );
      }
      const underflow = await session.readRow(row(0));
      expect(underflow).toMatchObject({
        ok: false,
        error: { code: "ADDRESS_ADJUST_UNDERFLOW" },
      });
      expect(transport.sentFrames).toHaveLength(3);
      const second = {
        ...entry.manifest,
        id: "offset-owner",
        contributes: {
          addressTransforms: [{
            id: "parameter-offset",
            protocol: "rtu",
            titleKey: "Offset",
          }],
        },
      };
      fixture.registry.register(second, {
        runtime: {
          activate(ctx) {
            ctx.registries.addressTransform.register({
              id: "parameter-offset",
              protocol: "rtu",
              titleKey: "Offset",
              apply: (address, parameters) =>
                ok(address + Number(parameters?.offset ?? 0)),
            });
          },
        },
      });
      const routed = {
        unitAddress: 2,
        protocol: "rtu",
        addressTransform: {
          transformId: "offset-owner:parameter-offset",
          enabled: true,
          parameters: { offset: 7 },
        },
      };
      const read = session.readRow(row(1), routed);
      await untilSent(4);
      expect(transport.sentFrames[3]).toEqual(
        appendCrc(Uint8Array.from([2, 3, 0, 8, 0, 1])),
      );
      transport.simulateData(appendCrc(Uint8Array.from([2, 3, 2, 0, 9])));
      expect(await read).toEqual(ok(9));
      const rawSession = session.getSession();
      if (!rawSession) throw new Error("Missing connected session");
      const untransformed = { ...routed, addressTransform: null };
      const blockingRead = session.readRow(row(1), untransformed);
      await untilSent(5);
      const pending = session.readRow(row(1), routed);
      const stopWatching = fixture.registry.subscribe(() =>
        rawSession.reconcilePluginContributions(),
      );
      await fixture.registry.setEnabled(second.id, false);
      stopWatching();
      expect(await pending).toMatchObject({
        ok: false,
        error: { code: "CANCELLED" },
      });
      expect(transport.sentFrames).toHaveLength(5);
      transport.simulateData(appendCrc(Uint8Array.from([2, 3, 2, 0, 9])));
      expect(await blockingRead).toEqual(ok(9));
      expect(await session.readRow(row(1), routed)).toMatchObject({
        ok: false,
        error: { code: "ADDRESS_TRANSFORM_INVALID" },
      });
      expect(transport.sentFrames).toHaveLength(5);
      const plain = session.readRow(row(1), {
        ...routed,
        addressTransform: null,
      });
      await untilSent(6);
      expect(transport.sentFrames[5]).toEqual(
        appendCrc(Uint8Array.from([2, 3, 0, 1, 0, 1])),
      );
      transport.simulateData(appendCrc(Uint8Array.from([2, 3, 2, 0, 9])));
      expect(await plain).toEqual(ok(9));
    } finally {
      await session.disconnect();
      await fixture.dispose();
    }
  });
});
