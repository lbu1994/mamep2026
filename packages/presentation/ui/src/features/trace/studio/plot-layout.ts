import type { TraceChannelProfile as Channel, TracePlot, TraceProfile } from "@mamep2026/domain";

export const PLOT_LIMIT = 32;
export type Side = "left" | "right";
export const sides: Side[] = ["left", "right"];

export function emptyPlot(plots: TracePlot[]): TracePlot {
  let id = 1;
  while (plots.some((p) => p.id === id)) id++;
  return { id, name: "", left: [], right: [], collapsed: false };
}

export function assign(plot: TracePlot, channel: Channel, channels: Channel[], preferred?: Side) {
  const clean = without(plot, channel.id);
  const matches = (side: Side) =>
    channels.find((c) => c.id === clean[side][0])?.unit.trim() === channel.unit.trim();
  const side = preferred ?? sides.find(matches) ?? sides.find((key) => !clean[key].length);
  if (!side || (clean[side].length && !matches(side))) return;
  return { ...clean, [side]: [...clean[side], channel.id] };
}

export function without(plot: TracePlot, id: string): TracePlot {
  return {
    ...plot,
    left: plot.left.filter((key) => key !== id),
    right: plot.right.filter((key) => key !== id),
  };
}

function addSource(plots: TracePlot[], c: Channel, channels: Channel[], origins?: Map<number, number>) {
  const candidates = origins ? plots.filter((p) => origins.get(p.id) === c.group) : plots;
  const preferred = origins && c.axisId ? (c.axisId === 2 ? "right" : "left") : undefined;
  const matching = candidates.find((p) =>
    sides.some((key) => channels.find((source) => source.id === p[key][0])?.unit.trim() === c.unit.trim()),
  );
  for (const p of matching ? [matching, ...candidates.filter((p) => p !== matching)] : candidates) {
    const next = assign(p, c, channels, preferred) ?? assign(p, c, channels);
    if (next) {
      plots[plots.indexOf(p)] = next;
      return;
    }
  }
  if (plots.length >= PLOT_LIMIT) return;
  const p = emptyPlot(plots);
  if (origins) {
    // Keep source group numbers available when one group needs several plots.
    if (!candidates.length) p.id = c.group;
    else while (origins.has(p.id) || channels.some((source) => source.group === p.id)) p.id++;
    origins.set(p.id, c.group);
  }
  p[preferred ?? "left"].push(c.id);
  plots.push(p);
}

export function layout(profile: TraceProfile) {
  if (profile.plots) return profile.plots;
  const plots: TracePlot[] = [];
  const origins = new Map<number, number>();
  for (const c of profile.channels) addSource(plots, c, profile.channels, origins);
  return plots;
}

export function plotted(profile: TraceProfile, plot: TracePlot) {
  return profile.channels.flatMap((c) => {
    const axisId = plot.left.includes(c.id) ? 1 : plot.right.includes(c.id) ? 2 : 0;
    return axisId ? [{ ...c, group: plot.id, axisId }] : [];
  });
}

export function channelLayout(profile: TraceProfile, channels: Channel[]) {
  const ids = new Set(channels.map((c) => c.id));
  const plots = layout(profile).map((p) => ({
    ...p,
    left: p.left.filter((id) => ids.has(id)),
    right: p.right.filter((id) => ids.has(id)),
  }));
  for (const c of channels) {
    const previous = profile.channels.find((old) => old.id === c.id);
    if (!previous) addSource(plots, c, channels);
    else if (previous.unit.trim() !== c.unit.trim()) {
      for (const [index, p] of plots.entries()) {
        const side = sides.find((key) => p[key].includes(c.id));
        if (!side) continue;
        const next = assign(p, c, channels, side) ?? assign(p, c, channels);
        if (!next) return;
        plots[index] = next;
      }
    }
  }
  return plots;
}

export function plotPatch(profile: TraceProfile, plots: TracePlot[]) {
  const heights = { ...profile.heights };
  for (const key of Object.keys(heights)) if (!plots.some((p) => String(p.id) === key)) delete heights[key];
  const scales = profile.scales.filter((a) =>
    plots.some((p) => p.id === a.group && (a.id === 1 ? p.left : p.right).length),
  );
  return { plots, heights, scales };
}
