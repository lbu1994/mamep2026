import { appendCrc } from "@mamep2026/protocol-modbus";
import type { Clock, TransportPort } from "@mamep2026/communication";
import { createMamepError, fail, ok, type MamepError } from "@mamep2026/domain";
import type { VirtualDevice } from "./device";
function failure(detail: string) {
  return createMamepError({
    code: "SIMULATION_ERROR",
    category: "transport",
    userMessageKey: "errors.internal",
    technicalMessage: detail,
  });
}
export class SimulationTransport implements TransportPort {
  readonly kind = "mock" as const;
  private active = false;
  private token = 0;
  timeoutMs = Infinity;
  onGenerationFailure?: (error: unknown) => void;
  private timer: { cancel(): void } | undefined;
  private readonly data = new Set<(chunk: Uint8Array) => void>();
  private readonly errors = new Set<(e: MamepError) => void>();
  private readonly closed = new Set<() => void>();
  readonly device: VirtualDevice;
  private readonly changed: () => void;
  private readonly clock: Clock;
  constructor(device: VirtualDevice, changed: () => void, clock: Clock) {
    this.device = device;
    this.changed = changed;
    this.clock = clock;
  }
  onData(cb: (data: Uint8Array) => void) {
    this.data.add(cb);
    return () => {
      // The session unsubscribes when the exchange completes, times out or is cancelled.
      if (this.data.delete(cb)) this.invalidate();
    };
  }
  onClose(cb: () => void) {
    this.closed.add(cb);
    return () => this.closed.delete(cb);
  }
  onError(cb: (e: MamepError) => void) {
    this.errors.add(cb);
    return () => this.errors.delete(cb);
  }
  isOpen() {
    return this.active;
  }
  async open() {
    this.active = true;
    return ok(undefined);
  }
  invalidate() {
    this.token++;
    this.timer?.cancel();
  }
  async close() {
    this.invalidate();
    if (this.active) {
      this.active = false;
      this.closed.forEach((cb) => cb());
    }
    return ok(undefined);
  }
  async write(bytes: Uint8Array) {
    if (!this.active) return fail(failure("Simulation is closed"));
    this.invalidate();
    const token = this.token;
    const frame = bytes.slice();
    const revision = this.device.revision;
    const current = () => this.active && token === this.token;
    if (frame[0] === 0) {
      await this.device.respond(frame);
      if (this.device.revision !== revision) this.changed();
      return ok(undefined);
    }
    // The session owns the timeout timer. A busy UI can delay both timers.
    // Preserve their order instead of discarding an earlier response by wall time.
    if (this.device.settings.delay >= this.timeoutMs) return ok(undefined);
    this.timer = this.clock.schedule(() => {
      if (!current() || revision !== this.device.revision) return;
      void this.device
        .respond(frame, current)
        .then((response) => {
          if (!current()) return;
          if (this.device.revision !== revision) this.changed();
          if (response) this.data.forEach((cb) => cb(response));
        })
        .catch((e: unknown) => {
          if (!current()) return;
          this.onGenerationFailure?.(e);
          // A failed generator affects this read only. Keep the virtual link open.
          const reply = appendCrc(
            Uint8Array.of(frame[0] ?? 0, (frame[1] ?? 0) | 128, 4),
          );
          this.data.forEach((cb) => cb(reply));
        });
    }, this.device.settings.delay);
    return ok(undefined);
  }
}
