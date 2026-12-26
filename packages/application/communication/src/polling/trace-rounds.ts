import type { RequestRoute, TraceBlock, TracePlan, TraceRound } from "@mamep2026/domain";
import { MAX_READ_QUANTITY } from "@mamep2026/protocol-modbus";
import type { CommunicationSession } from "../session/session";
import type { Clock, TimeoutHandle } from "../scheduler/clock";
import { createCancellationToken } from "../scheduler/cancellation";

interface Job {
  progress: { sequence: number; elapsed: number };
  sheetId: string;
  generation: number;
  plan: TracePlan;
  key: string;
  speedMs: number;
  route: RequestRoute;
}

function checkedReads({ plan, speedMs }: Job) {
  const reads = plan.reads.map((read) => ({ ...read }));
  if (
    !reads.length ||
    reads.length > 32 ||
    !Number.isInteger(speedMs) ||
    speedMs < 1 ||
    speedMs > 60000 ||
    reads.some(
      (read) =>
        !Number.isInteger(read.address) ||
        read.address < 0 ||
        read.address > 0xffffffff ||
        !Number.isInteger(read.quantity) ||
        read.quantity < 1 ||
        read.quantity > MAX_READ_QUANTITY,
    )
  )
    throw new RangeError("Invalid trace plan");
  return reads;
}

/** Submit one block at a time, retaining each result even if the next read fails. */
export function runTraceRounds(
  session: CommunicationSession,
  clock: Clock,
  job: Job,
  publish: (round: TraceRound) => void,
) {
  const { plan, key, sheetId, generation, route, speedMs } = job;
  const reads = checkedReads(job);
  const token = createCancellationToken();
  const now = () => clock.monotonicNow?.() ?? clock.now();
  const origin = now();
  let stopped = false;
  let timer: TimeoutHandle | undefined;
  const { progress } = job;
  const offset = progress.elapsed;
  let resumed = progress.sequence > 0;
  let failures = 0;
  let reducedAt: number | undefined;
  let connectionId = "";
  const identity = { version: 1 as const, key, sheetId, generation, taskId: plan.taskId, route };

  async function tick(): Promise<void> {
    if (stopped) return;
    const start = now();
    const timestamp = clock.now();
    const elapsed = progress.sequence === 0 ? 0 : offset + start - origin;
    if (elapsed >= (plan.durationMs ?? Infinity) && connectionId) {
      publish({
        ...identity,
        connectionId,
        sequence: progress.sequence + 1,
        timestamp,
        elapsed,
        duration: 0,
        interval: speedMs,
        expired: true,
        last: true,
        blocks: [],
      });
      return;
    }
    const blocks: TraceBlock[] = [];
    for (const read of reads) {
      if (stopped) return;
      const request = session.createReadRequest(
        read.address,
        read.quantity,
        { source: "trace", traceId: key, priority: "polling", route, cancelToken: token },
        { sheetId, rowId: read.rowId },
      );
      const result = await request.result;
      if (stopped) return;
      connectionId = request.context.connectionId;
      const block = { ...read, requestId: request.context.requestId };
      blocks.push(
        result.ok && result.value.length === read.quantity
          ? { ...block, words: result.value }
          : {
              ...block,
              words: [],
              error: result.ok ? "LENGTH_MISMATCH" : result.error.code,
            },
      );
    }
    const end = now();
    failures = blocks.every((block) => block.error) ? failures + 1 : 0;
    reducedAt = failures >= 5 ? (reducedAt ?? end) : undefined;
    const interval = Math.max(speedMs, reducedAt === undefined ? 0 : end - reducedAt >= 30000 ? 5000 : 1000);
    const duration = Math.max(0, end - start);
    const sequence = ++progress.sequence;
    progress.elapsed = elapsed + duration;
    const last =
      sequence >= (plan.rounds ?? Infinity) ||
      elapsed + Math.max(duration, interval) >= (plan.durationMs ?? Infinity);
    publish({
      ...identity,
      connectionId,
      sequence,
      resumed,
      timestamp,
      elapsed,
      duration,
      interval,
      blocks,
      last,
    });
    resumed = false;
    if (!stopped && !last)
      timer = clock.schedule(() => void tick(), Math.max(0, Math.ceil(interval - (now() - start))));
  }
  void tick();
  return () => {
    stopped = true;
    token.cancel("trace-stopped");
    timer?.cancel();
  };
}
