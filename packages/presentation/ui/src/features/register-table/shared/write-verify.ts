import type { ReadVerifySettings } from "@mamep2026/domain";

/** 写后回读配置选项（PRD §6.5.12）：Select value ↔ ReadVerifySettings。 */
type WriteVerifyOptionValue = "off" | "immediate" | "100" | "200" | "500";

export const WRITE_VERIFY_OPTIONS: Array<{
  value: WriteVerifyOptionValue;
  settings: ReadVerifySettings;
}> = [
  { value: "off", settings: { mode: "off", delayMs: null } },
  { value: "immediate", settings: { mode: "immediate", delayMs: null } },
  { value: "100", settings: { mode: "delayed", delayMs: 100 } },
  { value: "200", settings: { mode: "delayed", delayMs: 200 } },
  { value: "500", settings: { mode: "delayed", delayMs: 500 } },
];

export function writeVerifyToValue(settings: ReadVerifySettings): WriteVerifyOptionValue {
  if (settings.mode === "off") return "off";
  if (settings.mode === "immediate") return "immediate";
  return String(settings.delayMs) as WriteVerifyOptionValue;
}

export function writeVerifyOptionLabel(value: WriteVerifyOptionValue): string {
  if (value === "off") return "table.writeVerifyOff";
  if (value === "immediate") return "table.writeVerifyOn";
  return "table.writeVerifyOnDelay";
}

export function writeVerifyOptionMs(value: WriteVerifyOptionValue): number | null {
  return value === "100" || value === "200" || value === "500" ? Number(value) : null;
}
