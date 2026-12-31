import { it, expect } from "vitest";
import { createEmptyWorkspace, type TraceProfile } from "@mamep2026/domain";
import { parseWorkspace, serializeWorkspaceSnapshot } from "./schema";

it("round-trips layout only and rejects runtime state, invalid scales, duplicate IDs and a ninth window", () => {
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  if (!sheet) throw Error("Missing sheet");
  const profile: TraceProfile = {
    id: "w1",
    name: "Trace 1",
    number: 1,
    open: true,
    mode: "split",
    format: "both",
    axis: "timestamp",
    side: true,
    split: 40,
    width: 26,
    scales: [{ id: 2, group: 1, side: "right", lower: -20, upper: 40 }],
    heights: { "1": 0.4, "2": 1.6 },
    columns: ["duration"],
    columnWidths: { duration: 117 },
    analysis: "measure",
    scope: "cursors",
    log: "errors",
    waitSeconds: 0,
    config: { interval: 10, unit: "seconds", limit: 60, mode: "single" },
    trigger: {
      mode: "once",
      logic: "all",
      rules: [{ op: "rise", channel: "A", low: 10, high: 20 }],
      range: "percent",
      before: 30,
      after: 70,
      hysteresis: 1,
      sustain: 4,
      unit: "points",
      holdoff: 50,
    },
    channels: [],
  };
  const source = {
    id: "volts",
    rowId: "row1",
    name: "Voltage",
    address: 1,
    quantity: 1,
    unit: "V",
    type: "unsigned",
    scalar: false,
    color: 1,
    enabled: true,
    visible: true,
    group: 1,
    scale: 1,
    offset: 0,
    digits: 1,
  };
  profile.channels = [source, { ...source, id: "amps", rowId: "row2", unit: "A" }];
  const plot = {
    id: 1,
    name: "Overview",
    left: ["volts"],
    right: ["amps"],
    collapsed: false,
  };
  profile.plots = [plot, { ...plot, id: 2, name: "Detail", right: [], collapsed: true }];
  sheet.traceProfiles = [profile];
  const result = serializeWorkspaceSnapshot(workspace);
  if (!result.ok) throw Error(result.error.technicalMessage);
  const saved = JSON.parse(result.value.serialized);
  const restored = parseWorkspace(saved);
  if (!restored.ok) throw Error(restored.error.technicalMessage);
  expect(restored.value.sheets[0]?.traceProfiles).toEqual([profile]);
  for (const profiles of [
    [{ ...profile, history: [1] }],
    [{ ...profile, running: true }],
    [{ ...profile, plots: [plot, plot] }],
    [{ ...profile, plots: [{ ...plot, left: ["missing"] }] }],
    [{ ...profile, plots: [{ ...plot, right: ["volts"] }] }],
    [{ ...profile, plots: [{ ...plot, left: ["volts", "amps"], right: [] }] }],
    [{ ...profile, scales: [{ ...profile.scales[0], id: 3 }] }],
    [{ ...profile, scales: [profile.scales[0], profile.scales[0]] }],
    [{ ...profile, trigger: { ...profile.trigger, armed: true } }],
    [{ ...profile, trigger: { ...profile.trigger, rules: [] } }],
    [{ ...profile, trigger: { ...profile.trigger, after: 90 } }],
    [{ ...profile, trigger: { ...profile.trigger, holdoff: -1 } }],
    [profile, profile],
    [{ ...profile, scales: [{ ...profile.scales[0], upper: -30 }] }],
    Array.from({ length: 9 }, (_, i) => ({ ...profile, id: String(i) })),
  ]) {
    saved.sheets[0].traceProfiles = profiles;
    expect(parseWorkspace(saved).ok).toBe(false);
  }
});
