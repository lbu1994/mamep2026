import { createEmptyWorkspace } from "@mamep2026/domain";
import { parseWorkspace } from "@mamep2026/workspace";
import type { KeyValueStore } from "@mamep2026/platform-web";
import {
  deviceSchema,
  initialDevice,
  type VirtualDevice,
} from "@mamep2026/simulation";

export async function readDevice(store: KeyValueStore) {
  const raw = await store.get("device");
  const data = deviceSchema.safeParse(raw);
  if (data.success) return data.data;
  const backup = await store.get("device-backup");
  if (raw === undefined && backup === undefined) return initialDevice();
  const saved = deviceSchema.safeParse(backup);
  if (!saved.success) throw Error("Cannot recover simulation data");
  return saved.data;
}

export class DeviceStore {
  private readonly storage: KeyValueStore;
  private running: Promise<void> | undefined;
  private pending: VirtualDevice | undefined;
  constructor(storage: KeyValueStore) {
    this.storage = storage;
  }
  save(device: VirtualDevice) {
    this.pending = device;
    this.running ??= this.drain().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }
  private async drain() {
    while (this.pending) {
      const next = deviceSchema.parse(this.pending.snapshot());
      this.pending = undefined;
      const previous = await this.storage.get("device");
      if (deviceSchema.safeParse(previous).success)
        await this.storage.put("device-backup", previous);
      await this.storage.put("device", next);
    }
  }
}

export function readAppearance(raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("version" in raw) ||
    raw.version !== 1 ||
    !("preferences" in raw)
  )
    return;
  const parsed = parseWorkspace({
    ...createEmptyWorkspace(),
    preferences: raw.preferences,
  });
  return parsed.ok ? parsed.value.preferences : undefined;
}

export async function claimWindow(signal: AbortSignal) {
  if (!navigator.locks) throw Error("Simulation needs Web Locks");
  await new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request("mamep2026-simulation", { ifAvailable: true }, async (lock) => {
        if (!lock) {
          reject(Error("Simulation is already open"));
          return;
        }
        if (signal.aborted) {
          resolve();
          return;
        }
        await new Promise<void>((release) => {
          signal.addEventListener("abort", () => release(), { once: true });
          resolve();
        });
      })
      .catch(reject);
  });
}
