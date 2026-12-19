import { describe, expect, it } from "vitest";
import type { RequestRoute } from "@mamep2026/domain";
import {
  createDefaultRtuProfile,
  createDefaultTcpProfile,
} from "@mamep2026/domain";
import { CommunicationSession } from "./session";
import { DEFAULT_BROADCAST_SETTLE_MS } from "./broadcast";
import { PollingCoordinator } from "../polling/polling-coordinator";
import { WriteVerifyCoordinator } from "../scheduler/write-verify-coordinator";
import { FakeTransport } from "../testing/fake-transport";
import { ManualClock, advanceUntil } from "../testing/manual-clock";

const RTU_BROADCAST: RequestRoute = { unitAddress: 0, protocol: "rtu" };

function makeRtuSession(profile = createDefaultRtuProfile()) {
  const clock = new ManualClock();
  const transport = new FakeTransport();
  const session = new CommunicationSession({
    transport,
    clock,
    config: profile,
  });
  return { clock, transport, session };
}

async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

/** 等待 promise 完成，期间推进虚拟时钟（静默等待挂在虚拟时钟上）。 */
async function settle<T>(
  clock: ManualClock,
  promise: Promise<T>,
): Promise<T> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await advanceUntil(clock, () => done);
  return promise;
}

describe("RTU broadcast write (slave address 0)", () => {
  it("sends one FC10 frame with slave 0 and succeeds after the settle delay without a reply", async () => {
    const { clock, transport, session } = makeRtuSession();
    await session.connect();

    let settled = false;
    const pending = session.writeRegisters(0x0001, [0x1234], {
      source: "manual-write",
      route: RTU_BROADCAST,
    });
    void pending.then(() => {
      settled = true;
    });

    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    await flush();
    expect(transport.sentFrames).toHaveLength(1);
    expect(transport.sentFrames[0]?.[0]).toBe(0);
    expect(transport.sentFrames[0]?.[1]).toBe(0x10);
    // 未收到应答也不应失败，但需等待静默间隔后才结束。
    expect(settled).toBe(false);
    clock.advance(DEFAULT_BROADCAST_SETTLE_MS - 1);
    await flush();
    expect(settled).toBe(false);
    clock.advance(1);
    const result = await pending;
    expect(result).toEqual({
      ok: true,
      value: { kind: "write-succeeded-no-verify" },
    });
  });

  it("never retries a broadcast write even when retryCount allows it", async () => {
    const { clock, transport, session } = makeRtuSession({ ...createDefaultRtuProfile(), retryCount: 1 });
    await session.connect();

    const pending = session.writeRegisters(0x0001, [0x0001], {
      source: "manual-write",
      route: RTU_BROADCAST,
    });
    await settle(clock, pending);
    clock.advance(10_000);
    await flush();
    expect(transport.sentFrames).toHaveLength(1);
  });

  it("reports a transport write failure as failure instead of success", async () => {
    const { transport, session } = makeRtuSession();
    await session.connect();
    transport.setFailWrites(true);

    const result = await session.writeRegisters(0x0001, [0x0001], {
      source: "manual-write",
      route: RTU_BROADCAST,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("TRANSPORT_WRITE_FAILED");
    expect(transport.sentFrames).toHaveLength(0);
  });
});

describe("RTU broadcast read is rejected before sending", () => {
  it("rejects readRegister to slave 0 without touching the transport", async () => {
    const { transport, session } = makeRtuSession();
    await session.connect();

    const result = await session.readRegister(0x0001, {
      source: "manual-read",
      route: RTU_BROADCAST,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("BROADCAST_READ_NOT_ALLOWED");
    expect(transport.sentFrames).toHaveLength(0);
  });

  it("rejects readRegisters to slave 0 without touching the transport", async () => {
    const { transport, session } = makeRtuSession();
    await session.connect();

    const result = await session.readRegisters(0x0001, 2, {
      source: "manual-read",
      route: RTU_BROADCAST,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("BROADCAST_READ_NOT_ALLOWED");
    expect(transport.sentFrames).toHaveLength(0);
  });
});

describe("write verify and polling skip RTU broadcast", () => {
  it("does not read back after a broadcast write", async () => {
    const { clock, transport, session } = makeRtuSession();
    await session.connect();
    const verifier = new WriteVerifyCoordinator(session, clock);

    const pending = verifier.writeWithVerify(
      0x0001,
      0x1234,
      { mode: "immediate", delayMs: null },
      { route: RTU_BROADCAST },
    );
    const result = await settle(clock, pending);
    clock.advance(10_000);
    await flush();

    expect(result).toEqual({
      ok: true,
      value: { kind: "write-succeeded-no-verify" },
    });
    expect(transport.sentFrames).toHaveLength(1);
  });

  it("does not poll a slave-0 RTU target", async () => {
    const { clock, transport, session } = makeRtuSession();
    await session.connect();
    const polling = new PollingCoordinator(session, clock, {
      getIntervalMs: () => 100,
    });
    polling.setTargets([
      {
        key: "row-broadcast",
        sheetId: "sheet-1",
        address: 1,
        route: RTU_BROADCAST,
      },
    ]);

    polling.start();
    clock.advance(1000);
    polling.stop();
    await flush();
    expect(transport.sentFrames).toHaveLength(0);
  });
});

describe("TCP Unit ID 0 is an ordinary unit identifier", () => {
  it("sends a normal read frame with unit id 0", async () => {
    const clock = new ManualClock();
    const transport = new FakeTransport();
    const session = new CommunicationSession({
      transport,
      clock,
      config: createDefaultTcpProfile(),
      protocol: "tcp",
      unitId: 0,
    });
    await session.connect();

    void session.readRegister(0x0001, {
      source: "manual-read",
      route: { unitAddress: 0, protocol: "tcp" },
    });
    await advanceUntil(clock, () => transport.sentFrames.length === 1);
    expect(transport.sentFrames).toHaveLength(1);
    expect(transport.sentFrames[0]?.[6]).toBe(0);
  });
});
