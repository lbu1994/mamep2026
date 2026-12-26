import type { TraceScale } from "@mamep2026/domain";
import { ticks, points } from "./series";
import type { Channel } from "./channels";
import type { View } from "./useView";
import type { TraceFrame } from "@mamep2026/application";

export function axisFor(view: View, c: Channel): TraceScale {
  const id = c.axisId ?? 1;
  return (
    view.profile.scales.find((a) => a.id === id && a.group === c.group) ?? {
      group: c.group,
      id,
      side: id === 1 ? "left" : "right",
      lower: null,
      upper: null,
    }
  );
}
export function changeAxis(view: View, axis: TraceScale) {
  const others = view.profile.scales.filter(
    (a) =>
      !(a.group === axis.group && a.id === axis.id) &&
      view.profile.channels.some((c) => c.group === a.group && (c.axisId ?? 1) === a.id),
  );
  view.patch({ scales: [...others, axis] });
}
export function margins(view: View) {
  const sides = new Map<number, { left: Set<number>; right: Set<number> }>();
  for (const c of view.channels) {
    const axis = axisFor(view, c);
    const taken = sides.get(c.group) ?? { left: new Set<number>(), right: new Set<number>() };
    taken[axis.side].add(axis.id);
    sides.set(c.group, taken);
  }
  const groups = [...sides.values()];
  return {
    left: Math.max(1, ...groups.map((g) => g.left.size)) * 67,
    right: Math.max(18, ...groups.map((g) => g.right.size * 67)),
  };
}
export function plotAxes(view: View, channels: Channel[], data: TraceFrame[], w: number, h: number) {
  const axes = [...new Set(channels.map((c) => c.axisId ?? 1))]
    .map((id) => channels.find((c) => (c.axisId ?? 1) === id))
    .flatMap((c) => (c ? [axisFor(view, c)] : []));
  const { left, right } = margins(view);
  const width = Math.max(1, w - left - right);
  const height = Math.max(1, h - 29);
  let l = 0,
    r = 0;
  const groups = axes.map((axis) => {
    const lines = channels
      .filter((c) => (c.axisId ?? 1) === axis.id)
      .map((c) => ({ c, series: points(data, view.axis, view.range, width, c) }));
    const auto = ticks(
      Math.min(...lines.map((s) => s.series.min)),
      Math.max(...lines.map((s) => s.series.max)),
    );
    const bottom = axis.lower ?? auto.bottom,
      top = axis.upper ?? auto.top;
    const step = axis.lower === null ? auto.step : (top - bottom) / 5;
    const count = Math.max(1, Math.min(12, Math.round((top - bottom) / step)));
    const x = axis.side === "left" ? -67 * l++ : width + 67 * r++;
    return {
      axis,
      x,
      lines,
      top,
      bottom,
      count,
      step,
      scale: (n: number) => (height * (top - n)) / (top - bottom),
    };
  });
  return { left, width, height, groups };
}
export type Layout = ReturnType<typeof plotAxes>;
