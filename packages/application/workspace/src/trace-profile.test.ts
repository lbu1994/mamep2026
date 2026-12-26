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
