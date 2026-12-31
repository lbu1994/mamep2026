import type { AddressTransformConfig } from "@mamep2026/domain";
import { z } from "zod";

export const tables = [
  "holding-register",
  "input-register",
  "coil",
  "discrete-input",
] as const;
export type Table = (typeof tables)[number];
export const signals = [
  "fixed",
  "sine",
  "triangle",
  "saw",
  "random",
  "counter",
  "toggle",
] as const;
export const faults = [
  "normal",
  "timeout",
  "function",
  "address",
  "value",
  "ignore",
] as const;
export const isBit = (table: Table) =>
  table === "coil" || table === "discrete-input";
const word = z.int().min(0).max(65535);
const slave = z.int().min(1).max(247);
const percent = z.number().min(0).max(100);
const range = z.object({
  slave,
  table: z.enum(tables),
  start: word,
  end: word,
});
const rule = range
  .extend({
    source: z.union([
      z.enum(signals),
      z.string().regex(/^[a-z][a-z0-9-]{0,79}:[a-z][a-z0-9-]{0,79}$/),
    ]),
    min: word,
    max: word,
    period: z.int().min(1).max(86400000),
    offset: z.int().min(-86400000).max(86400000),
    fault: z.enum(faults),
  })
  .strict()
  .refine(
    (r) =>
      r.start <= r.end && r.min <= r.max && (!isBit(r.table) || r.max <= 1),
  );
export type Rule = z.infer<typeof rule>;
export const maxRules = 256;
export const settingsSchema = z
  .object({
    delay: z.int().min(0).max(60000),
    timeout: percent,
    exception: percent,
    speed: z.number().min(0.1).max(10),
    paused: z.boolean(),
    rules: z.array(rule).max(maxRules),
  })
  .strict()
  .refine(
    (s) =>
      s.timeout + s.exception <= 100 &&
      !s.rules.some((a, i) =>
        s.rules
          .slice(i + 1)
          .some(
            (b) =>
              a.table === b.table &&
              a.slave === b.slave &&
              a.start <= b.end &&
              b.start <= a.end,
          ),
      ),
  );
export type Settings = z.infer<typeof settingsSchema>;
export const maxCells = 262144;
export const deviceSchema = z
  .object({
    schemaVersion: z.literal(0),
    settings: settingsSchema,
    elapsed: z.number().nonnegative(),
    cells: z
      .array(
        z
          .tuple([z.int().min(0).max(247), z.enum(tables), word, word])
          .refine(([, t, , v]) => !isBit(t) || v <= 1),
      )
      .max(maxCells),
  })
  .strict();
export type DeviceData = z.infer<typeof deviceSchema>;
export type Cell = DeviceData["cells"][number];
export interface GenerationRequest {
  slaveAddress: number;
  tableType: Table;
  startAddress: number;
  quantity: number;
  simulationTimeMs: number;
}
export interface SimulationControls {
  settings(): Settings;
  isReadOnly(
    slave: number,
    address: number,
    count: number,
    transform: AddressTransformConfig | null,
  ): boolean;
  subscribeRules(listener: () => void): () => void;
  configure(settings: Settings, restore?: boolean): Promise<void>;
  reset(): Promise<void>;
}
export const signalPeriodMs = 1000;

export function defaultRule(
  table: Table = "holding-register",
  address = 0,
  source: Rule["source"] = "fixed",
  min = 0,
  max = 0,
): Rule {
  return {
    slave: 1,
    table,
    start: address,
    end: address,
    source,
    min,
    max,
    period: signalPeriodMs,
    offset: 0,
    fault: "normal",
  };
}
const signalTables = ["holding-register", "input-register"] as const;
export const exampleSignals = [
  { address: 0, name: "Frequency", source: "sine", min: 20, max: 80 },
  { address: 1, name: "Voltage", source: "random", min: 215, max: 225 },
  { address: 2, name: "Current", source: "triangle", min: 0, max: 100 },
  { address: 3, name: "Speed", source: "saw", min: 0, max: 3000 },
  { address: 4, name: "Power", source: "counter", min: 0, max: 65535 },
] as const;

export const exampleControls = [
  { address: 5, name: "Speed Setpoint", dataType: "unsigned", value: 1500 },
  { address: 6, name: "Current Limit", dataType: "unsigned", value: 100 },
  { address: 7, name: "Control Word", dataType: "hex", value: 1 },
  { address: 8, name: "Temperature Offset", dataType: "signed", value: 65526 },
  { address: 9, name: "Power", dataType: "unsigned", value: 125 },
] as const;

export function isExampleSignal(rule: Rule) {
  return (
    rule.slave === 1 &&
    signalTables.some((table) => table === rule.table) &&
    rule.start === rule.end &&
    exampleSignals.some(
      (signal) =>
        signal.address === rule.start && signal.source === rule.source,
    )
  );
}

export function exampleRules(): Rule[] {
  return [
    ...exampleSignals.map(({ address, source, min, max }) =>
      defaultRule("holding-register", address, source, min, max),
    ),
    defaultRule("discrete-input", 0, "toggle", 0, 1),
    defaultRule("discrete-input", 1, "toggle", 0, 1),
  ];
}

// FC04 follows the five example signals unless an input rule covers the address.
// Only the editable rules belong in the settings dialog and device snapshot.
export function effectiveRules(rules: Rule[]): Rule[] {
  const active = [...rules];
  for (const rule of rules) {
    if (rule.table !== "holding-register" || !isExampleSignal(rule)) continue;
    if (
      rules.some(
        (other) =>
          other.table === "input-register" &&
          other.slave === rule.slave &&
          other.start <= rule.start &&
          other.end >= rule.start,
      )
    )
      continue;
    active.push({ ...rule, table: "input-register" });
  }
  return active;
}

export function initialDevice(): DeviceData {
  return {
    schemaVersion: 0,
    elapsed: 0,
    cells: [
      ...exampleControls.map(({ address, value }): Cell => [
        1,
        "holding-register",
        address,
        value,
      ]),
      [1, "coil", 1, 1],
      [1, "discrete-input", 2, 1],
    ],
    settings: {
      delay: 20,
      speed: 1,
      timeout: 0,
      exception: 0,
      paused: false,
      rules: exampleRules(),
    },
  };
}
export function sample(rule: Rule, time: number): number | undefined {
  const { source, min, max, period, offset } = rule;
  const preset = isExampleSignal(rule);
  const n = (time + offset) / (preset ? signalPeriodMs : period);
  const phase = n - Math.floor(n);
  const span = max - min;
  switch (source) {
    case "fixed":
      return min;
    case "sine":
      return Math.round(min + (span * (1 + Math.sin(2 * Math.PI * phase))) / 2);
    case "triangle":
      return Math.round(min + span * (1 - Math.abs(2 * phase - 1)));
    case "saw":
      return Math.round(min + span * phase);
    case "counter":
      return min + (((Math.floor(n) % (span + 1)) + (span + 1)) % (span + 1));
    case "toggle":
      return phase < 0.5 ? min : max;
    case "random": {
      const step = preset ? Math.floor(n) : Math.floor(n * 32);
      const seed = Math.sin(step * 17 + 31) * 17455;
      return min + Math.floor((seed - Math.floor(seed)) * (span + 1));
    }
    default:
      return undefined;
  }
}
