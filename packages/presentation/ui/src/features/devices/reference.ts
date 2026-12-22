import type { DeviceItem } from "@mamep2026/register-table";
export function reference({ register: r }: DeviceItem) {
  return (["min", "max", "default"] as const)
    .filter((k) => r[k] !== undefined)
    .map(
      (k) =>
        k.charAt(0).toUpperCase() +
        k.slice(1) +
        ": " +
        r[k] +
        (r.unit && typeof r[k]==="number" ? " " + r.unit : ""),
    )
    .join(" · ");
}
