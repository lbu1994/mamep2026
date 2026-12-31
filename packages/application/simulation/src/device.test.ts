import { describe, it, expect, vi } from "vitest";
import { appendCrc } from "@mamep2026/protocol-modbus";
import {
  VirtualDevice,
  initialDevice,
  defaultRule,
  settingsSchema,
  SimulationTransport,
  exampleWorkspace,
} from "./index";

const frame = (...bytes: number[]) => appendCrc(Uint8Array.from(bytes));
const generate = async () => [125];
describe("Simulation RTU", () => {
  it("returns an exception for an invalid generator without closing the transport", async () => {
    const data = initialDevice();
    data.cells = [];
    data.settings.rules = [defaultRule("input-register", 0, "signals:custom")];
    const device = new VirtualDevice(data, async () => [65536]);
    const port = new SimulationTransport(device, vi.fn(), {
      now: () => 0,
      schedule: (cb) => {
        cb();
        return { cancel: vi.fn() };
      },
    });
    const response = new Promise<Uint8Array>((resolve) => port.onData(resolve));
    await port.open();
    await port.write(frame(1, 4, 0, 0, 0, 1));
    expect(await response).toEqual(frame(1, 132, 4));
    expect(port.isOpen()).toBe(true);
  });
  it("applies broadcasts without replying and isolates later writes", async () => {
    const d = new VirtualDevice(initialDevice(), generate);
    expect(await d.respond(frame(0, 16, 0, 5, 0, 1, 2, 0, 90))).toBeNull();
    await d.respond(frame(2, 16, 0, 5, 0, 1, 2, 0, 12));
    expect(await d.respond(frame(1, 3, 0, 5, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 90),
    );
    expect(await d.respond(frame(2, 3, 0, 5, 0, 1))).toEqual(
      frame(2, 3, 2, 0, 12),
    );
  });
  it("isolates stations and tables and restores writes", async () => {
    const device = new VirtualDevice(initialDevice(), generate);
    expect(
      await device.respond(frame(1, 16, 0, 5, 0, 2, 4, 0, 42, 1, 2)),
    ).toEqual(frame(1, 16, 0, 5, 0, 2));
    const restored = new VirtualDevice(device.snapshot(), generate);
    expect(await restored.respond(frame(1, 3, 0, 5, 0, 2))).toEqual(
      frame(1, 3, 4, 0, 42, 1, 2),
    );
    expect(await restored.respond(frame(2, 3, 0, 5, 0, 2))).toEqual(
      frame(2, 3, 4, 0, 0, 0, 0),
    );
    expect(await restored.respond(frame(1, 15, 0, 0, 0, 9, 2, 130, 1))).toEqual(
      frame(1, 15, 0, 0, 0, 9),
    );
    expect(await restored.respond(frame(1, 1, 0, 0, 0, 9))).toEqual(
      frame(1, 1, 2, 130, 1),
    );
    expect(await restored.respond(frame(1, 2, 0, 2, 0, 1))).toEqual(
      frame(1, 2, 1, 1),
    );
    expect(await restored.respond(frame(1, 3, 0, 5, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 42),
    );
  });
  it("validates CRC, byte counts, range and quantity before writes", async () => {
    const d = new VirtualDevice(initialDevice(), generate);
    expect(await d.respond(Uint8Array.of(1, 3, 0, 1, 0, 1, 0, 0))).toBeNull();
    expect(await d.respond(frame(1, 16, 0, 5, 0, 2, 2, 0, 17))).toEqual(
      frame(1, 144, 3),
    );
    expect(await d.respond(frame(1, 3, 255, 255, 0, 2))).toEqual(
      frame(1, 131, 2),
    );
    expect(await d.respond(frame(1, 3, 0, 0, 0, 0))).toEqual(frame(1, 131, 3));
    expect(await d.respond(frame(1, 6, 0, 0, 0, 1))).toEqual(frame(1, 134, 1));
    expect(await d.respond(frame(1, 3, 0, 5, 0, 1))).toEqual(
      frame(1, 3, 2, 5, 220),
    );
  });
});
describe("Simulation exchange lifetime", () => {
  function delayedPort() {
    const device = new VirtualDevice(initialDevice(), generate);
    const jobs: (() => void)[] = [];
    let now = 0;
    const port = new SimulationTransport(device, vi.fn(), {
      now: () => now,
      schedule: (callback) => {
        jobs.push(callback);
        return { cancel: vi.fn() };
      },
    });
    port.timeoutMs = 100;
    return {
      port,
      device,
      jobs,
      advance: (ms: number) => {
        now += ms;
      },
    };
  }

  it("delivers an earlier timer when a busy UI delays both response and timeout", async () => {
    const { port, jobs, advance } = delayedPort();
    const receive = vi.fn();
    port.onData(receive);
    await port.open();
    await port.write(frame(1, 3, 0, 5, 0, 1));
    advance(133);
    jobs[0]?.();
    await vi.waitFor(() =>
      expect(receive).toHaveBeenCalledWith(frame(1, 3, 2, 5, 220)),
    );
  });

  it("does not apply pending writes once the exchange listener is gone", async () => {
    const { port, device, jobs } = delayedPort();
    const unsubscribe = port.onData(vi.fn());
    await port.open();
    await port.write(frame(1, 16, 0, 5, 0, 1, 2, 0, 77));
    unsubscribe();
    jobs[0]?.();
    expect(await device.respond(frame(1, 3, 0, 5, 0, 1))).toEqual(
      frame(1, 3, 2, 5, 220),
    );
  });

  it("leaves a configured timeout to the session without writing", async () => {
    const { port, device, jobs } = delayedPort();
    device.configure({ ...device.settings, delay: port.timeoutMs });
    await port.open();
    await port.write(frame(1, 16, 0, 5, 0, 1, 2, 0, 77));
    expect(jobs).toHaveLength(0);
    expect(await device.respond(frame(1, 3, 0, 5, 0, 1))).toEqual(
      frame(1, 3, 2, 5, 220),
    );
  });
});
describe("Default register signals", () => {
  it("samples the same five signals over FC03 and FC04 with a one-second period", async () => {
    let time = 0;
    const d = new VirtualDevice(initialDevice(), generate, () => time);
    expect(
      d.settings.rules.map((r) => [r.table, r.start, r.end, r.period]),
    ).toEqual([
      ...[0, 1, 2, 3, 4].map((address) => [
        "holding-register",
        address,
        address,
        1000,
      ]),
      ...[0, 1].map((address) => ["discrete-input", address, address, 1000]),
    ]);
    const read = async (ms: number) => {
      time = ms;
      const response = await d.respond(frame(1, 3, 0, 0, 0, 5));
      if (!response) throw Error("Missing signal response");
      const input = await d.respond(frame(1, 4, 0, 0, 0, 5));
      expect(input).toEqual(frame(1, 4, 10, ...response.slice(3, -2)));
      const view = new DataView(response.buffer, response.byteOffset);
      return Array.from({ length: 5 }, (_, i) => view.getUint16(3 + i * 2));
    };
    const first = await read(0);
    expect(first).toEqual([50, 220, 0, 0, 0]);
    expect(await read(250)).toEqual([80, 220, 50, 750, 0]);
    expect(await read(500)).toEqual([50, 220, 100, 1500, 0]);
    expect(await read(750)).toEqual([20, 220, 50, 2250, 0]);
    expect(await read(1000)).toEqual([50, 216, 0, 0, 1]);
    expect(await read(1250)).toEqual([80, 216, 50, 750, 1]);
  });
  it("writes and restores all five independent words at addresses 5 through 9", async () => {
    const d = new VirtualDevice(initialDevice(), generate);
    expect(
      await d.respond(
        frame(1, 16, 0, 5, 0, 5, 10, 0, 51, 0, 62, 0, 73, 0, 84, 0, 95),
      ),
    ).toEqual(frame(1, 16, 0, 5, 0, 5));
    const restored = new VirtualDevice(d.snapshot(), generate);
    expect(await restored.respond(frame(1, 3, 0, 5, 0, 5))).toEqual(
      frame(1, 3, 10, 0, 51, 0, 62, 0, 73, 0, 84, 0, 95),
    );
    expect(await restored.respond(frame(1, 3, 0, 10, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 0),
    );
  });
  it("rejects single, overlapping and broadcast writes before any word changes", async () => {
    const d = new VirtualDevice(initialDevice(), generate, () => 0);
    const original = d.snapshot();
    for (let address = 0; address <= 4; address++) {
      expect(await d.respond(frame(1, 16, 0, address, 0, 1, 2, 0, 77))).toEqual(
        frame(1, 144, 2),
      );
    }
    expect(await d.respond(frame(1, 16, 0, 4, 0, 2, 4, 0, 1, 0, 2))).toEqual(
      frame(1, 144, 2),
    );
    expect(await d.respond(frame(0, 16, 0, 4, 0, 2, 4, 0, 1, 0, 2))).toBeNull();
    expect(d.snapshot()).toEqual(original);
    expect(await d.respond(frame(2, 16, 0, 0, 0, 1, 2, 0, 77))).toEqual(
      frame(2, 16, 0, 0, 0, 1),
    );
    expect(await d.respond(frame(2, 3, 0, 0, 0, 1))).toEqual(
      frame(2, 3, 2, 0, 77),
    );
    expect(await d.respond(frame(1, 3, 0, 0, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 50),
    );
  });
});

describe("Simulation signals and timing", () => {
  it("stops a multi-rule read when the request expires", async () => {
    const data = initialDevice();
    data.cells = [];
    data.settings.rules = [0, 1].map((address) =>
      defaultRule("input-register", address, "example:source"),
    );
    let current = true;
    const plugin = vi.fn(async () => {
      current = false;
      return [70];
    });
    const device = new VirtualDevice(data, plugin);
    expect(
      await device.respond(frame(1, 4, 0, 0, 0, 2), () => current),
    ).toBeNull();
    expect(plugin).toHaveBeenCalledTimes(1);
  });
  it("pauses signals and uses one timestamp for a generator range", async () => {
    let time = 0;
    const plugin = vi.fn(async () => [7, 8]);
    const d = new VirtualDevice(initialDevice(), plugin, () => time);
    time = 250;
    expect(await d.respond(frame(1, 3, 0, 0, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 80),
    );
    d.configure({ ...d.settings, paused: true });
    time = 6000;
    expect(await d.respond(frame(1, 3, 0, 0, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 80),
    );
    d.configure({
      ...d.settings,
      rules: [
        { ...defaultRule("holding-register", 10, "example:test"), end: 11 },
      ],
    });
    expect(await d.respond(frame(1, 3, 0, 10, 0, 2))).toEqual(
      frame(1, 3, 4, 0, 7, 0, 8),
    );
    expect(plugin).toHaveBeenCalledWith("example:test", {
      slaveAddress: 1,
      tableType: "holding-register",
      startAddress: 10,
      quantity: 2,
      simulationTimeMs: 250,
    });
  });
  it("preserves manual overrides until restored and rejects overlapping rules", async () => {
    const d = new VirtualDevice(initialDevice(), generate);
    const r = defaultRule("holding-register", 30, "fixed", 33, 33);
    d.configure({ ...d.settings, rules: [r] });
    await d.respond(frame(1, 16, 0, 30, 0, 1, 2, 0, 67));
    expect(await d.respond(frame(1, 3, 0, 30, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 67),
    );
    d.configure({ ...d.settings, rules: [{ ...r, fault: "ignore" }] }, true);
    await d.respond(frame(1, 16, 0, 30, 0, 1, 2, 0, 92));
    expect(await d.respond(frame(1, 3, 0, 30, 0, 1))).toEqual(
      frame(1, 3, 2, 0, 33),
    );
    expect(
      settingsSchema.safeParse({ ...d.settings, rules: [r, r] }).success,
    ).toBe(false);
  });
  it("gives address rules priority over global timeouts", async () => {
    const d = new VirtualDevice(
      initialDevice(),
      generate,
      () => 0,
      () => 0,
    );
    d.configure({
      ...d.settings,
      timeout: 100,
      rules: [{ ...defaultRule(), fault: "value" }],
    });
    expect(await d.respond(frame(1, 3, 0, 0, 0, 1))).toEqual(frame(1, 131, 3));
    expect(await d.respond(frame(1, 3, 0, 1, 0, 1))).toBeNull();
  });
  it("cancels a delayed write on close and rejects obsolete callbacks after reopen", async () => {
    const d = new VirtualDevice(initialDevice(), generate);
    const jobs: (() => void)[] = [];
    const cancel = vi.fn();
    const port = new SimulationTransport(d, vi.fn(), {
      now: () => 0,
      schedule: (cb) => {
        jobs.push(cb);
        return { cancel };
      },
    });
    await port.open();
    await port.write(frame(1, 16, 0, 5, 0, 1, 2, 0, 77));
    await port.close();
    await port.open();
    jobs[0]?.();
    expect(cancel).toHaveBeenCalled();
    expect(await d.respond(frame(1, 3, 0, 5, 0, 1))).toEqual(
      frame(1, 3, 2, 5, 220),
    );
  });
  it("uses ten single-word rows and binds plots only to the five signals", () => {
    const w = exampleWorkspace({
      language: "en-US",
      theme: "auto",
      themePrimary: null,
    });
    expect(w.sheets).toHaveLength(4);
    const holding = w.sheets[0];
    const profile = holding?.traceProfiles?.[0];
    const addresses = [0, 1, 2, 3, 4];
    expect(holding?.type).toBe("holding-register");
    const names = ["Frequency", "Voltage", "Current", "Speed", "Power"];
    expect(holding?.rows.slice(0, 5).map((row) => row.name)).toEqual(names);
    expect(w.sheets[1]?.type).toBe("input-register");
    expect(w.sheets[1]?.rows.map((row) => row.name)).toEqual(names);
    expect(profile?.channels.map((channel) => channel.name)).toEqual(names);
    expect(profile?.plots?.map((plot) => plot.name)).toEqual(names);
    expect(holding?.rows.map((r) => r.addressValue?.value)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(holding?.rows.every((row) => row.registerCount === 1)).toBe(true);
    expect(
      w.sheets.slice(1).flatMap((sheet) => sheet.traceProfiles ?? []),
    ).toEqual([]);
    expect(profile?.channels.map((c) => c.address)).toEqual(addresses);
    expect(profile?.plots).toHaveLength(5);
    for (const [index, address] of addresses.entries()) {
      const row = holding?.rows[index];
      const channel = profile?.channels[index];
      expect(row?.addressValue?.value).toBe(address);
      expect(channel?.rowId).toBe(row?.rowId);
      expect(profile?.plots?.[index]).toMatchObject({
        id: index + 1,
        left: [channel?.id],
        right: [],
      });
    }
  });
});
