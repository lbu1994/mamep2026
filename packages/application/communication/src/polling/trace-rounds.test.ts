import { describe, expect, it } from "vitest";
import { createDefaultRtuProfile, type TraceRound } from "@mamep2026/domain";
import { appendCrc } from "@mamep2026/protocol-modbus";
import { CommunicationSession } from "../session/session";
import { FakeTransport } from "../testing/fake-transport";
import { ManualClock, advanceUntil } from "../testing/manual-clock";
import { TraceCoordinator } from "./trace-coordinator";

async function setup(count = 2, limit = 1, durationMs?: number) {
  const clock = new ManualClock();
  const transport = new FakeTransport();
  const logged: Array<string | undefined> = [];
  const session = new CommunicationSession({
    onLog: (event) => {
      if (event.source === "trace") logged.push(event.traceId);
    },
    transport,
    clock,
    config: createDefaultRtuProfile(),
    slaveAddress: 1,
  });
  await session.connect();
  const coordinator = new TraceCoordinator(session, clock);
  const rounds: TraceRound[] = [];
  coordinator.onRound((r) => rounds.push(r));
  const reads = [
    { rowId: "a", address: 100, quantity: 3 },
    { rowId: "b", address: 110, quantity: 1 },
  ].slice(0, count);
  coordinator.start("window", 100, 100, 3, undefined, {
    rowId: "a",
    sheetId: "s",
    generation: 1,
    plan: { version: 1, taskId: "t", reads, rounds: limit, durationMs },
  });
  const waitForRead = async (n: number) => {
    await advanceUntil(clock, () => transport.sentFrames.length === n);
    expect(transport.sentFrames).toHaveLength(n);
  };
  const respond = (ok: boolean) =>
    transport.simulateData(appendCrc(Uint8Array.from(ok ? [1, 3, 6, 0, 10, 0, 11, 0, 12] : [1, 0x83, 2])));
  await waitForRead(1);
  return { clock, coordinator, transport, rounds, respond, waitForRead, logged };
}
describe("Multi-channel sampling", () => {
  it("does not submit a late round when the timer runs after the cutoff", async () => {
    const { clock, rounds, respond, transport } = await setup(1, 10, 150);
    respond(true);
    await advanceUntil(clock, () => rounds.length === 1);
    clock.advance(250);
    expect(transport.sentFrames).toHaveLength(1);
    expect(rounds[1]).toMatchObject({ expired: true, last: true, blocks: [] });
  });
  it("publishes one row per round with independent request IDs and partial failures", async () => {
    const { clock, transport, rounds, respond, waitForRead, logged } = await setup();
    respond(true);
    await waitForRead(2);
    expect(logged).toEqual(["window", "window", "window"]);
    expect(rounds).toHaveLength(0);
    expect(Array.from(transport.sentFrames[1] ?? []).slice(0, 6)).toEqual([1, 3, 0, 110, 0, 1]);
    respond(false);
    await advanceUntil(clock, () => rounds.length === 1);
    expect(rounds[0]).toMatchObject({
      key: "window",
      sequence: 1,
      elapsed: 0,
      last: true,
      taskId: "t",
      blocks: [{ words: [10, 11, 12] }, { error: expect.any(String), words: [] }],
    });
    expect(rounds[0]?.blocks[0]?.requestId).not.toBe(rounds[0]?.blocks[1]?.requestId);
    clock.advance(500);
    expect(transport.sentFrames).toHaveLength(2);
  });
  it("cancels the remaining blocks and ignores in-flight results", async () => {
    const { clock, transport, coordinator, respond, rounds } = await setup();
    coordinator.stop("window");
    respond(true);
    await advanceUntil(clock, () => clock.now() > 500);
    expect(rounds).toHaveLength(0);
    expect(transport.sentFrames).toHaveLength(1);
  });
  it("backs off after five failed rounds and restores the requested period on success", async () => {
    const { clock, rounds, respond, waitForRead } = await setup(1, 6);
    for (let n = 1; n <= 6; n++) {
      await waitForRead(n);
      respond(n === 6);
      await advanceUntil(clock, () => rounds.length === n);
    }
    expect(rounds.map((r) => r.interval)).toEqual([100, 100, 100, 100, 1000, 100]);
    expect((rounds[5]?.elapsed ?? 0) - (rounds[4]?.elapsed ?? 0)).toBeGreaterThanOrEqual(1000);
  });
});
