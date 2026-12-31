import { expect, it } from "vitest";
import { appendCrc } from "@mamep2026/protocol-modbus";
import {
  activateExampleSignals,
  defaultRule,
  exampleWorkspace,
  initialDevice,
  VirtualDevice,
} from "./index";

const workspace = () =>
  exampleWorkspace({ language: "en-US", theme: "auto", themePrimary: null });
function savedExample() {
  const w = workspace();
  const profile = w.sheets[0]?.traceProfiles?.[0];
  if (!profile) throw Error("Missing Signals");
  for (const sheet of w.sheets.slice(0, 2)) {
    for (const row of sheet.rows.slice(0, 5)) row.name = "Rated " + row.name;
  }
  for (const entry of [...profile.channels, ...(profile.plots ?? [])])
    entry.name = "Rated " + entry.name;
  return { w, profile };
}

it("binds saved Signals to both register tables without clearing other device data", async () => {
  const { w, profile } = savedExample();
  const custom = profile.channels[0];
  if (!custom) throw Error("Missing first channel");
  custom.name = "Motor frequency";
  profile.split = 67;
  const data = initialDevice();
  data.cells = [1500, 100, 1, 65526, 16712, 2847].map((value, address) => [
    1,
    "holding-register",
    address,
    value,
  ]);
  data.settings.rules = [defaultRule("holding-register", 20, "fixed", 55, 55)];
  const device = new VirtualDevice(
    data,
    async () => [],
    () => 0,
  );
  activateExampleSignals(w, device);
  const names = ["Frequency", "Voltage", "Current", "Speed", "Power"];
  expect(w.sheets[0]?.rows.slice(0, 5).map((r) => r.name)).toEqual(names);
  expect(w.sheets[1]?.rows.map((r) => r.name)).toEqual(names);
  expect(profile.channels.map((c) => c.name)).toEqual([
    "Motor frequency",
    ...names.slice(1),
  ]);
  expect(profile.plots?.map((p) => p.name)).toEqual(names);
  expect(profile.split).toBe(67);
  expect(device.snapshot().cells).toEqual(data.cells);
  expect(device.settings.rules).toContainEqual(data.settings.rules[0]);
  const restored = new VirtualDevice(
    device.snapshot(),
    async () => [],
    () => 0,
  );
  for (const fc of [3, 4]) {
    expect(
      await restored.respond(appendCrc(Uint8Array.of(1, fc, 0, 0, 0, 5))),
    ).toEqual(
      appendCrc(Uint8Array.of(1, fc, 10, 0, 50, 0, 220, 0, 0, 0, 0, 0, 0)),
    );
  }
  expect(restored.isReadOnly(1, 0, 5)).toBe(true);
  expect(restored.isReadOnly(1, 5, 5)).toBe(false);
});

it("keeps custom sources, input overrides and deleted holding rules", () => {
  const { w } = savedExample();
  const data = initialDevice();
  data.settings.rules = [
    defaultRule("holding-register", 1, "random", 215, 225),
    defaultRule("holding-register", 4, "counter", 0, 65535),
    defaultRule("holding-register", 2, "plugin:signal"),
    defaultRule("input-register", 1, "random", 100, 110),
  ];
  const d = new VirtualDevice(
    data,
    async () => [],
    () => 0,
  );
  activateExampleSignals(w, d);
  expect(d.settings.rules.map((r) => r.source)).toEqual([
    "random",
    "counter",
    "plugin:signal",
    "random",
    "toggle",
    "toggle",
  ]);
  expect(d.isReadOnly(1, 0, 1)).toBe(false);
  expect(d.isReadOnly(1, 1, 1)).toBe(true);
  expect(d.isReadOnly(1, 2, 1)).toBe(false);
});

it("maps the input example to five holding rules and keeps the two discrete toggles", async () => {
  const { w } = savedExample();
  const data = initialDevice();
  data.settings.rules = data.settings.rules.map((rule) =>
    rule.table === "holding-register"
      ? { ...rule, table: "input-register" }
      : rule,
  );
  const d = new VirtualDevice(
    data,
    async () => [],
    () => 0,
  );
  activateExampleSignals(w, d);
  expect(d.settings.rules).toEqual(initialDevice().settings.rules);
  const input = async () =>
    d.respond(appendCrc(Uint8Array.of(1, 4, 0, 0, 0, 1)));
  const holding = async () =>
    d.respond(appendCrc(Uint8Array.of(1, 3, 0, 0, 0, 1)));
  const rules = d.settings.rules.map((rule) =>
    rule.source === "sine" ? { ...rule, min: 10, max: 20 } : rule,
  );
  d.configure({ ...d.settings, rules });
  expect(await input()).toEqual(appendCrc(Uint8Array.of(1, 4, 2, 0, 15)));
  expect(await holding()).toEqual(appendCrc(Uint8Array.of(1, 3, 2, 0, 15)));
  d.configure({
    ...d.settings,
    rules: [...rules, defaultRule("input-register", 0, "fixed", 72, 72)],
  });
  expect(await input()).toEqual(appendCrc(Uint8Array.of(1, 4, 2, 0, 72)));
  expect(await holding()).toEqual(appendCrc(Uint8Array.of(1, 3, 2, 0, 15)));
  expect(d.snapshot().settings.rules).toHaveLength(8);
});

it("keeps all input rules when holding signals have been customized", () => {
  const { w } = savedExample();
  const data = initialDevice();
  const inputs = data.settings.rules
    .filter((rule) => rule.table === "holding-register")
    .map((rule) => ({ ...rule, table: "input-register" as const }));
  data.settings.rules = [
    defaultRule("holding-register", 0, "fixed", 80, 80),
    ...inputs,
    ...data.settings.rules.filter((rule) => rule.table === "discrete-input"),
  ];
  const device = new VirtualDevice(
    data,
    async () => [],
    () => 0,
  );
  activateExampleSignals(w, device);
  expect(device.snapshot()).toEqual(data);
});

it("leaves a workspace without the example profile and its rules alone", () => {
  const { w } = savedExample();
  const sheet = w.sheets[0];
  if (!sheet) throw Error("Missing holding sheet");
  sheet.traceProfiles = [];
  const data = initialDevice();
  data.settings.rules = [];
  const d = new VirtualDevice(
    data,
    async () => [],
    () => 0,
  );
  activateExampleSignals(w, d);
  expect(d.snapshot()).toEqual(data);
  expect(sheet.rows[0]?.name).toBe("Rated Frequency");
});
