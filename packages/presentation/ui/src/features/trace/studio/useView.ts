import { layout } from "./plot-layout";
import { useMemo, useState } from "react";
import type { TraceProfile } from "@mamep2026/domain";
import type { TraceFrame } from "@mamep2026/application";
import type { Capture } from "./capture";
import { sample } from "./measurement";
import { editProfile } from "./registry";
import type { Range } from "./series";

export type Marker = "a" | "b";
export function useView(capture: Capture, profile: TraceProfile) {
  const archive = capture.archive;
  const clock = archive?.clock ?? "wall";
  const axis =
    clock === "no" ? "no" : clock === "relative" && profile.axis === "timestamp" ? "elapsed" : profile.axis;
  const [triggerDialog, setTriggerDialog] = useState(false);
  const [panel, showPanel] = useState<"search" | "jump" | "records" | null>(
    archive?.event ? "records" : null,
  );
  const [zoom, setZoom] = useState<Range | null>(archive?.range ?? null);
  const [marks, mark] = useState<{ a: number | null; b: number | null }>({
    a: archive?.a ?? null,
    b: archive?.b ?? null,
  });
  const [active, arm] = useState<Marker>("a");
  const [preview, hover] = useState<number | null>(null);
  const [previous, save] = useState<Range | null>(null);
  const plots = useMemo(() => layout(profile), [profile]);
  const [editingPlot, editPlot] = useState<number | null>(null);
  const [expanded, expand] = useState<number | null>(null);
  const rows = capture.history.view;
  const frozen = capture.history.isFrozen;
  const first = rows[0]?.[axis] ?? 0,
    latest = rows.at(-1)?.[axis] ?? first;
  const span = zoom
    ? zoom.end - zoom.start
    : Math.max(
        axis === "no" ? 10 : capture.config.interval * 10,
        Math.min(axis === "no" ? 500 : 30000, latest - first),
      );
  const max = Math.max(latest, first + span);
  const end = frozen && zoom ? Math.max(first + span, Math.min(zoom.end, max)) : max;
  const range = { start: end - span, end };
  const patch = (change: Partial<TraceProfile>) => editProfile(capture.id, change);
  function reset() {
    setZoom(null);
    mark({ a: null, b: null });
    hover(null);
    arm("a");
    save(null);
    expand(null);
  }
  function center(row: TraceFrame) {
    if (row[axis] < range.start || row[axis] > range.end)
      setZoom({ start: row[axis] - span / 2, end: row[axis] + span / 2 });
  }
  function select(row: TraceFrame, key: Marker = active) {
    capture.freeze();
    hover(null);
    arm(key);
    mark((old) => ({ ...old, [key]: row.no }));
    center(row);
  }
  function choose(a: TraceFrame, b: TraceFrame) {
    capture.freeze();
    hover(null);
    mark({ a: a.no, b: b.no });
    arm("b");
    center(b);
  }
  function move(step: number) {
    const selected = sample(rows, marks[active] ?? rows.at(-1)?.no ?? 0);
    const row = selected ? rows[rows.indexOf(selected) + step] : undefined;
    if (row) select(row);
  }
  function erase() {
    mark((old) => ({ ...old, [active]: null }));
    arm(active === "a" ? "b" : "a");
  }
  function setRange(next: Range | null, remember = false) {
    if (remember) save(range);
    hover(null);
    setZoom(next);
  }
  function toggleGroup(id: number) {
    expand(expanded === id ? null : id);
  }
  function keyboard(e: React.KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && ["g", "f"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      e.stopPropagation();
      showPanel(e.key.toLowerCase() === "g" ? "jump" : "search");
      return;
    }
    if (e.target instanceof Element && e.target.closest("input,select,textarea,button,.ant-modal")) return;
    if (e.key === "Escape" && expanded !== null) {
      expand(null);
      e.stopPropagation();
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Delete"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Delete") erase();
    else move(e.key === "ArrowLeft" ? -1 : 1);
  }
  const selected = marks[active];
  return {
    rows,
    clock,
    triggerDialog,
    setTriggerDialog,
    trigger: capture.trigger,
    event: capture.archive?.event,
    search: capture.search,
    panel,
    showPanel,
    channels: capture.channels.filter((c) => c.visible),
    axis,
    range,
    frozen,
    selected,
    preview,
    hover,
    active,
    ...marks,
    freeze: () => capture.freeze(),
    profile,
    patch,
    setRange,
    select,
    choose,
    move,
    erase,
    arm,
    keyboard,
    reset,
    plots,
    editingPlot,
    editPlot,
    expanded,
    toggleGroup,
    back: previous
      ? () => {
          setZoom(previous);
          save(null);
        }
      : null,
    setAxis: (axis: TraceProfile["axis"]) => {
      setZoom(null);
      save(null);
      patch({ axis });
    },
  };
}
export type View = ReturnType<typeof useView>;
