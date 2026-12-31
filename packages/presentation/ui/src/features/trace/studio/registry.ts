import { channelLayout, plotPatch } from "./plot-layout";
import type { Archive } from "./history/archive";
import { newRowId } from "@mamep2026/domain";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { SheetId, TraceProfile } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import type { AppStoreState } from "../../../state/app-store-types";

interface Offline {
  profile: TraceProfile;
  sheetId: SheetId;
  archive: Archive;
}
export function archived(id: string) {
  return useDesk.getState().offline.find((p) => p.profile.id === id);
}
export function openHistory(archive: Archive, sheetId: SheetId) {
  if (fullDesk(useAppStore.getState())) throw RangeError("Window limit");
  const id = "offline-" + newRowId();
  const profile = { ...archive.profile, id, open: true };
  useDesk.setState((s) => ({
    offline: [...s.offline, { profile, sheetId, archive }],
  }));
  focusWindow(id);
}
const useDesk = create(() => ({
  offline: [] as Offline[],
  order: [] as string[],
}));
const sheets = () => useAppStore.getState().workspace.sheets;
const all = () => sheets().flatMap((sheet) => sheet.traceProfiles ?? []);
export const MAX_TRACE_PROFILES = 128;
export function fullDesk(s: AppStoreState, offlineCount = useDesk.getState().offline.length) {
  return (
    offlineCount +
      s.workspace.sheets.reduce(
        (sum, sheet) => sum + (sheet.traceProfiles?.filter((p) => p.open).length ?? 0),
        0,
      ) >=
    8
  );
}
export function useTraceWindowsFull() {
  const offlineCount = useDesk((s) => s.offline.length);
  return useAppStore((s) => fullDesk(s, offlineCount));
}
export function useTraceWindows() {
  const profiles = useAppStore(
    useShallow((s) =>
      s.workspace.sheets.flatMap((sheet) => sheet.traceProfiles?.filter((p) => p.open) ?? []),
    ),
  );
  const order = useDesk((s) => s.order);
  const offline = useDesk((s) => s.offline);
  return [...profiles, ...offline.map((o) => o.profile)]
    .map((profile) => ({
      profile,
      sheetId:
        archived(profile.id)?.sheetId ??
        sheets().find((sheet) => sheet.traceProfiles?.includes(profile))?.sheetId,
    }))
    .sort((a, b) => order.indexOf(a.profile.id) - order.indexOf(b.profile.id));
}
export function focusWindow(id: string) {
  const order = useDesk.getState().order;
  if (order.at(-1) !== id)
    useDesk.setState({
      order: [...order.filter((key) => key !== id).slice(-7), id],
    });
}
function changeProfiles(sheetId: SheetId, update: (profiles: TraceProfile[]) => TraceProfile[]) {
  const workspace = useAppStore.getState().workspace;
  const sheet = workspace.sheets.find((s) => s.sheetId === sheetId);
  if (!sheet) return;
  const traceProfiles = update(sheet.traceProfiles ?? []);
  useAppStore.setState({
    workspace: {
      ...workspace,
      updatedAt: Date.now(),
      sheets: workspace.sheets.map((s) => (s === sheet ? { ...s, traceProfiles } : s)),
    },
  });
}
function mergeProfile(profile: TraceProfile, patch: Partial<TraceProfile>) {
  if (!patch.channels) return { ...profile, ...patch };
  const plots = channelLayout(profile, patch.channels);
  return plots ? { ...profile, ...patch, ...plotPatch(profile, plots) } : profile;
}
export function editProfile(id: string, patch: Partial<TraceProfile> | null) {
  if (archived(id)) {
    useDesk.setState((s) => ({
      offline: s.offline.flatMap((o) =>
        o.profile.id !== id
          ? [o]
          : !patch || patch.open === false
            ? []
            : [{ ...o, profile: mergeProfile(o.profile, patch) }],
      ),
    }));
    return;
  }
  const sheet = sheets().find((s) => s.traceProfiles?.some((p) => p.id === id));
  if (!sheet) return;
  changeProfiles(sheet.sheetId, (profiles) =>
    patch === null
      ? profiles.filter((p) => p.id !== id)
      : profiles.map((p) => (p.id === id ? mergeProfile(p, patch) : p)),
  );
}
export function createProfile(sheetId: SheetId, title: string): TraceProfile | undefined {
  const sheet = sheets().find((s) => s.sheetId === sheetId);
  if (
    !sheet ||
    fullDesk(useAppStore.getState()) ||
    (sheet.traceProfiles?.length ?? 0) >= MAX_TRACE_PROFILES
  )
    return;
  const profiles = all();
  let number = 1;
  while (profiles.some((p) => p.number === number)) number++;
  const id = "trace-" + newRowId();
  return {
    id,
    number,
    name: title + " " + number,
    open: true,
    channels: [],
    config: { interval: 100, limit: 10000, unit: "points", mode: "continuous" },
    mode: "wave",
    format: "value",
    axis: "elapsed",
    side: null,
    split: 60,
    width: 29,
    scales: [],
    columns: [],
    columnWidths: {},
    analysis: null,
    scope: "all",
    waitSeconds: 0,
    log: "errors",
  };
}

export function insertProfile(sheetId: SheetId, profile: TraceProfile) {
  changeProfiles(sheetId, (entries) => [...entries, profile]);
  focusWindow(profile.id);
}

export function newWindow(sheetId: SheetId, title = "Trace") {
  const profile = createProfile(sheetId, title);
  if (!profile) return false;
  insertProfile(sheetId, profile);
  return true;
}
export function openProfile(p: TraceProfile) {
  if (!p.open) {
    if (fullDesk(useAppStore.getState())) return;
    editProfile(p.id, { open: true });
  }
  focusWindow(p.id);
  document.getElementById("window-" + p.id)?.focus();
}
export function closeWindow(id: string) {
  editProfile(id, { open: false });
}
