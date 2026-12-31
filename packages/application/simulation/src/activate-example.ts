import type { Workspace } from "@mamep2026/domain";
import type { VirtualDevice } from "./device";
import {
  exampleRules,
  exampleSignals,
  maxRules,
  signalPeriodMs,
  type Rule,
} from "./settings";

function covers(rule: Rule, preset: Rule) {
  return (
    rule.slave === preset.slave &&
    rule.table === preset.table &&
    rule.start <= preset.start &&
    rule.end >= preset.end
  );
}

function isDefaultSignal(rule: Rule) {
  return (
    rule.slave === 1 &&
    (rule.table === "input-register" || rule.table === "holding-register") &&
    rule.start === rule.end &&
    rule.period === signalPeriodMs &&
    rule.offset === 0 &&
    rule.fault === "normal" &&
    exampleSignals.some(
      (signal) =>
        signal.address === rule.start &&
        signal.source === rule.source &&
        signal.min === rule.min &&
        signal.max === rule.max,
    )
  );
}

function bindRules(device: VirtualDevice) {
  const settings = device.settings;
  const defaults = exampleRules();
  const holding = defaults.filter((rule) => rule.table === "holding-register");
  const holdingRules = settings.rules.filter((rule) =>
    holding.some((preset) => covers(rule, preset)),
  );
  const stockInputs = settings.rules.filter(
    (rule) => rule.table === "input-register" && isDefaultSignal(rule),
  );
  // Only fold the full input example into an empty or identical holding group.
  // Partial groups and custom holding rules need their own input values.
  const bindHolding = holdingRules.length === 0;
  const foldInputs =
    stockInputs.length === holding.length &&
    (bindHolding ||
      (holdingRules.length === holding.length &&
        holdingRules.every(isDefaultSignal)));
  const rules = foldInputs
    ? settings.rules.filter((rule) => !stockInputs.includes(rule))
    : settings.rules;
  const missing = defaults.filter(
    (preset) =>
      (preset.table !== "holding-register" || bindHolding) &&
      !rules.some((rule) => covers(rule, preset)),
  );
  if (!foldInputs && !missing.length) return;
  if (missing.length + rules.length > maxRules) return;
  const registers = missing.filter((rule) => rule.table === "holding-register");
  const bits = missing.filter((rule) => rule.table === "discrete-input");
  device.configure({ ...settings, rules: [...registers, ...rules, ...bits] });
}

// The workspace and device can be saved or reset independently. Bind the
// built-in Signals profile without discarding manual values or custom ranges.
export function activateExampleSignals(
  workspace: Workspace,
  device: VirtualDevice,
  fresh = false,
) {
  const holding = workspace.sheets.find(
    (sheet) =>
      sheet.type === "holding-register" &&
      sheet.slaveAddress === 1 &&
      sheet.traceProfiles?.some(
        (profile) => profile.id === "simulation-signals",
      ),
  );
  const profile = holding?.traceProfiles?.find(
    (item) => item.id === "simulation-signals",
  );
  if (!holding || !profile) return;
  const input = workspace.sheets.find(
    (sheet) => sheet.type === "input-register" && sheet.slaveAddress === 1,
  );
  let refresh = fresh;
  for (const { address, name } of exampleSignals) {
    const channel = profile.channels.find(
      (c) => c.id === "signal-" + address && c.address === address,
    );
    const row = holding.rows.find(
      (r) => r.rowId === channel?.rowId && r.addressValue?.value === address,
    );
    if (!channel || !row) continue;
    const plot = profile.plots?.find(
      (p) => p.left.includes(channel.id) || p.right.includes(channel.id),
    );
    const inputRow = input?.rows.find((r) => r.addressValue?.value === address);
    for (const item of [row, inputRow, channel, plot]) {
      if (item?.name === "Rated " + name) {
        item.name = name;
        refresh = true;
      }
    }
  }
  if (refresh) bindRules(device);
}
