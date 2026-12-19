import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CommunicationSession,
  createCancellationToken,
} from "@mamep2026/communication";
import { createDefaultRtuProfile, ok } from "@mamep2026/domain";
import { runtimeFromLocalEntry } from "@mamep2026/plugin-api/host";
import { appendCrc } from "@mamep2026/protocol-modbus";
import { FakeTransport, VirtualClock } from "@mamep2026/test-kit";
import { createPluginTestHarness } from "@mamep2026/test-kit/plugin";
import * as entry from "../../src/plugin";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

function setup() {
  const fixture = createPluginTestHarness();
  expect(
    fixture.registry.register(entry.manifest, {
      source: "installed",
      runtime: runtimeFromLocalEntry(entry),
      executionMode: "same-process",
    }).ok,
  ).toBe(true);
  const clock = new VirtualClock();
  const transport = new FakeTransport();
  const onLog = vi.fn();
  const session = new CommunicationSession({
    transport,
    clock,
    onLog,
    config: {
      ...createDefaultRtuProfile(),
      requestTimeoutMs: 100,
      retryCount: 0,
    },
    protocol: entry.CUSTOM_FUNCTION_PROTOCOL_ID,
    codecRegistry: fixture.codecs,
  });
  cleanup.push(
    () => fixture.dispose(),
    async () => {
      await session.disconnect();
    },
  );
  const until = async (ready: () => boolean) => {
    for (let step = 0; step < 400 && !ready(); step++) {
      clock.advance(5);
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(ready()).toBe(true);
  };
  return { ...fixture, session, clock, transport, until, onLog };
}

describe("custom function codec through the unified session", () => {
  it("sends FC65/FC66 frames, decodes values and consumes the scaled data type", async () => {
    const { session, transport, until, dataTypes, onLog } = setup();
    await session.connect();
    const read = session.readRegistersAt([1], { source: "manual-read" });
    await until(() => transport.sentFrames.length === 1);
    expect(transport.sentFrames[0]).toEqual(
      appendCrc(Uint8Array.from([1, 0x65, 0, 1, 0, 1])),
    );
    transport.simulateData(
      appendCrc(Uint8Array.from([1, 0x65, 2, 0x12, 0x34])),
    );
    expect(await read).toEqual(ok([0x1234]));
    expect(onLog).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: "request",
        protocol: entry.CUSTOM_FUNCTION_PROTOCOL_ID,
        bytes: transport.sentFrames[0],
      }),
    );

    const parsed = dataTypes.parse("12.5", entry.CUSTOM_PLUGIN_DATA_TYPE);
    expect(parsed).toEqual(ok(125));
    if (!parsed.ok) throw new Error("Scaled input rejected");
    const write = session.writeRegistersAt(
      [{ address: 1, value: parsed.value }],
      { source: "manual-write" },
    );
    await until(() => transport.sentFrames.length === 2);
    expect(transport.sentFrames[1]).toEqual(
      appendCrc(Uint8Array.from([1, 0x66, 0, 1, 0, 1, 2, 0, 125])),
    );
    transport.simulateData(appendCrc(Uint8Array.from([1, 0x66, 0, 1, 0, 1])));
    expect(await write).toEqual(ok({ kind: "write-succeeded-no-verify" }));
    expect(dataTypes.format(125, entry.CUSTOM_PLUGIN_DATA_TYPE)).toBe("12.5");
    expect(dataTypes.parse("invalid", entry.CUSTOM_PLUGIN_DATA_TYPE).ok).toBe(
      false,
    );
  });

  it("cancels a queued request before sending it", async () => {
    const { session, transport, until } = setup();
    await session.connect();
    const first = session.readRegistersAt([1], { source: "manual-read" });
    await until(() => transport.sentFrames.length === 1);
    const token = createCancellationToken();
    const queued = session.readRegistersAt([2], {
      source: "manual-read",
      cancelToken: token,
    });
    token.cancel();
    transport.simulateData(appendCrc(Uint8Array.from([1, 0x65, 2, 0, 42])));
    expect(await first).toEqual(ok([42]));
    expect(await queued).toMatchObject({
      ok: false,
      error: { code: "CANCELLED" },
    });
    expect(transport.sentFrames).toHaveLength(1);
  });

  it.each(["timeout", "exception", "disable", "uninstall"] as const)(
    "settles %s and ignores a late response",
    async (failure) => {
      const { session, registry, transport, until } = setup();
      await session.connect();
      const token = createCancellationToken();
      const pending = session.readRegistersAt([1], {
        source: "manual-read",
        cancelToken: token,
      });
      await until(() => transport.sentFrames.length === 1);
      if (failure === "exception")
        transport.simulateData(appendCrc(Uint8Array.from([1, 0xe5, 2])));
      if (failure === "disable")
        await registry.setEnabled(entry.manifest.id, false);
      if (failure === "uninstall")
        expect(registry.unregister(entry.manifest.id).ok).toBe(true);
      let done = false;
      const settled = pending.then((result) => {
        done = true;
        return result;
      });
      await until(() => done);
      const result = await settled;
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.category).toBe(
          failure === "exception"
            ? "modbus-exception"
            : failure === "timeout"
              ? "timeout"
              : "cancellation",
        );
      }
      transport.simulateData(appendCrc(Uint8Array.from([1, 0x65, 2, 0, 42])));
      expect(transport.sentFrames).toHaveLength(1);
    },
  );
});
