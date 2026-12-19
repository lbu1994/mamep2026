import { describe, expect, it } from "vitest";
import {
  createDefaultRtuProfile,
  createMamepError,
  fail,
  ok,
  type DevicePdu,
} from "@mamep2026/domain";
import { appendCrc } from "@mamep2026/protocol-modbus";
import { devicePduFrame, devicePduParser } from "./device-pdu";
import { CommunicationSession } from "../session/session";
import { FakeTransport } from "../testing/fake-transport";
import { ManualClock, advanceUntil } from "../testing/manual-clock";

const request: DevicePdu = {
  pdu: [0x41, 0x10],
  response: [
    {
      match: { offset: 1, value: 0 },
      size: 3,
      lengthField: { offset: 2, bytes: 1, endian: "big" },
    },
    { match: { offset: 1, value: 1 }, size: 3 },
  ],
};

describe("bounded device PDU exchanges", () => {
  it("revokes ownership, discards late results, and expires idle tokens", async () => {
    const clock = new ManualClock();
    const transport = new FakeTransport();
    const session = new CommunicationSession({
      transport,
      clock,
      config: createDefaultRtuProfile(),
    });
    await session.connect();
    const events: boolean[] = [];
    session.onDeviceTransfer((active) => events.push(active));
    const opened = await session.deviceRequest(
      { version: 0, action: "open", pluginId: "fixture", unitAddress: 9 },
      () => ok(undefined),
    );
    if (!opened.ok || opened.value.token === undefined)
      throw new Error("Open failed");
    const token = opened.value.token;
    expect(
      await session.deviceRequest(
        { version: 0, action: "exchange", pluginId: "other", token, request },
        () => ok(undefined),
      ),
    ).toMatchObject({ ok: false });
    const pending = session.deviceRequest(
      { version: 0, action: "exchange", pluginId: "fixture", token, request },
      () => ok(undefined),
    );
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    session.releaseDeviceTransfer("fixture");
    transport.simulateData(appendCrc(Uint8Array.from([9, 0x41, 1, 7])));
    expect(await pending).toMatchObject({ ok: false });
    expect(events).toEqual([true, false]);
    await session.deviceRequest(
      { version: 0, action: "open", pluginId: "fixture", unitAddress: 9 },
      () => ok(undefined),
    );
    clock.advance(30_001);
    expect(events).toEqual([true, false, true, false]);
    const denied = () =>
      fail(
        createMamepError({
          code: "PLUGIN_PERMISSION_DENIED",
          category: "permission",
          userMessageKey: "errors.internal",
          technicalMessage: "Device tool access is not authorized.",
        }),
      );
    expect(
      await session.deviceRequest(
        { version: 0, action: "open", pluginId: "fixture", unitAddress: 9 },
        denied,
      ),
    ).toMatchObject({ ok: false });
    expect(transport.sentFrames).toHaveLength(1);
    let releaseState = "";
    session.onDeviceTransfer((active) => {
      if (!active) releaseState = session.getState();
    });
    await session.deviceRequest(
      { version: 0, action: "open", pluginId: "fixture", unitAddress: 9 },
      () => ok(undefined),
    );
    await session.disconnect();
    expect(releaseState).toBe("disconnecting");
  });

  it("joins RTU fragments and validates the CRC and length field", () => {
    const frame = appendCrc(Uint8Array.from([9, 0x41, 0, 2, 0x12, 0x34]));
    const parser = devicePduParser(request, 9, false, 0);
    expect(parser.push(frame.slice(0, 4))).toEqual({ done: false });
    expect(parser.push(frame.slice(4))).toMatchObject({
      done: true,
      outcome: ok({ kind: "read", values: [0x41, 0, 2, 0x12, 0x34] }),
    });
    frame[frame.length - 1] = (frame[frame.length - 1] ?? 0) ^ 1;
    expect(devicePduParser(request, 9, false, 0).push(frame)).toMatchObject({
      done: true,
      outcome: { ok: false },
    });
  });

  it("discards stale TCP transactions and rejects mismatched MBAP/PDU lengths", () => {
    const response: DevicePdu = {
      pdu: [0x41, 1, 7],
      response: request.response,
    };
    const parser = devicePduParser(request, 7, true, 12);
    expect(parser.push(devicePduFrame(response, 7, true, 11))).toEqual({
      done: false,
    });
    expect(parser.push(devicePduFrame(response, 7, true, 12))).toMatchObject({
      done: true,
      outcome: { ok: true },
    });
    expect(
      devicePduParser(request, 7, true, 12).push(
        devicePduFrame({ ...response, pdu: [0x41, 1, 7, 8] }, 7, true, 12),
      ),
    ).toMatchObject({ done: true, outcome: { ok: false } });
  });

  it("recognizes short Modbus exception responses", () => {
    const parser = devicePduParser(request, 2, false, 0);
    expect(parser.push(appendCrc(Uint8Array.from([2, 0xc1, 2])))).toMatchObject(
      { done: true, outcome: ok({ kind: "exception", exceptionCode: 2 }) },
    );
  });

  it("rejects oversized declared payloads before allocating them", () => {
    expect(
      devicePduParser(request, 2, false, 0).push(
        Uint8Array.from([2, 0x41, 0, 255]),
      ),
    ).toMatchObject({ done: true, outcome: { ok: false } });
  });

  it("keeps a device reservation across unrelated registry updates and releases a revoked owner immediately", async () => {
    const clock = new ManualClock();
    const transport = new FakeTransport();
    const session = new CommunicationSession({
      transport,
      clock,
      config: createDefaultRtuProfile(),
    });
    await session.connect();
    let active = true;
    const authorize = () =>
      active
        ? ok(undefined)
        : fail(
            createMamepError({
              code: "PLUGIN_PERMISSION_DENIED",
              category: "plugin",
              userMessageKey: "errors.pluginPermissionDenied",
              technicalMessage: "owner disabled",
            }),
          );
    const open = {
      version: 0 as const,
      action: "open" as const,
      pluginId: "owner",
      unitAddress: 1,
    };
    const first = await session.deviceRequest(open, authorize);
    if (!first.ok || !first.value.token)
      throw new Error("Expected reservation");
    session.reconcilePluginContributions();
    expect((await session.deviceRequest(open, authorize)).ok).toBe(false);
    expect(
      (
        await session.deviceRequest(
          { ...open, action: "close", token: first.value.token },
          authorize,
        )
      ).ok,
    ).toBe(true);
    const second = await session.deviceRequest(open, authorize);
    if (!second.ok || !second.value.token)
      throw new Error("Expected second reservation");
    active = false;
    session.reconcilePluginContributions();
    expect(
      (
        await session.deviceRequest(
          { ...open, action: "exchange", token: second.value.token, request },
          () => ok(undefined),
        )
      ).ok,
    ).toBe(false);
    expect(transport.sentFrames).toHaveLength(0);
    expect(
      (
        await session.deviceRequest({ ...open, pluginId: "another" }, () =>
          ok(undefined),
        )
      ).ok,
    ).toBe(true);
    await session.disconnect();
  });

  it("pins the selected address, owns the scheduler, and never retries a timeout", async () => {
    const clock = new ManualClock();
    const transport = new FakeTransport();
    const session = new CommunicationSession({
      transport,
      clock,
      config: {
        ...createDefaultRtuProfile(),
        requestTimeoutMs: 20,
        retryCount: 3,
      },
    });
    await session.connect();
    const opened = await session.deviceRequest(
      { version: 0, action: "open", pluginId: "fixture", unitAddress: 9 },
      () => ok(undefined),
    );
    if (!opened.ok || opened.value.token === undefined)
      throw new Error("Open failed");
    expect(
      await session.readRegister(1, { source: "manual-read" }),
    ).toMatchObject({ ok: false, error: { code: "DEVICE_BUSY" } });
    const exchange = session.deviceRequest(
      {
        version: 0,
        action: "exchange",
        pluginId: "fixture",
        token: opened.value.token,
        request,
      },
      () => ok(undefined),
    );
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    expect(transport.sentFrames[0]?.[0]).toBe(9);
    await advanceUntil(clock, () => clock.now() >= 40);
    expect(await exchange).toMatchObject({
      ok: false,
      error: { category: "timeout" },
    });
    expect(transport.sentFrames).toHaveLength(1);
    await session.disconnect();
    await session.connect();
    expect(
      await session.deviceRequest(
        {
          version: 0,
          action: "exchange",
          pluginId: "fixture",
          token: opened.value.token,
          request,
        },
        () => ok(undefined),
      ),
    ).toMatchObject({ ok: false });
    expect(transport.sentFrames).toHaveLength(1);
  });
});
