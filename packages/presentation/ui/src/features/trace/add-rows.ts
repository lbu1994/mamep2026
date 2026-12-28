import type { TraceProfile } from "@mamep2026/domain";
import { traceReservation } from "@mamep2026/application";
import { useAppStore } from "../../state/app-store";
import { selectedSources, traceTarget, type TraceSelection } from "./row-targets";
import { appendChannels } from "./studio/channels";
import { findCapture, onCaptureMount } from "./studio/protection";
import { createProfile, editProfile, insertProfile, openProfile } from "./studio/registry";
import { traceBudget } from "./studio/trigger/session";

function waitForMount(selection: TraceSelection, id: string, requireActive: boolean) {
  const { sheetId, workspaceId } = selection;
  return new Promise<boolean>((resolve) => {
    function finish(ready: boolean) {
      clearTimeout(timer);
      unsubscribe();
      unwatch();
      resolve(ready);
    }
    function check() {
      const { workspace, activeSheetId } = useAppStore.getState();
      const sheet = workspace.sheets.find((s) => s.sheetId === sheetId);
      if (
        workspace.workspaceId !== workspaceId ||
        (requireActive && (activeSheetId ?? workspace.activeSheetId) !== sheetId) ||
        !sheet?.traceProfiles?.some((p) => p.id === id && p.open)
      )
        finish(false);
      else if (findCapture(sheetId, id)) finish(true);
    }
    const timer = setTimeout(() => finish(false), 10000);
    const unsubscribe = useAppStore.subscribe(check);
    const unwatch = onCaptureMount(check);
    check();
  });
}

export async function addTraceRows(
  selection: TraceSelection,
  target: Pick<TraceProfile, "id" | "open"> | null,
  title: string,
) {
  const { sheetId } = selection;
  if (target?.open && !findCapture(sheetId, target.id)) {
    if (!(await waitForMount(selection, target.id, true))) return { error: "trace.changed" } as const;
  }
  // 菜单展开、加载模块及等待窗口挂载期间，用户可能已经切表或删除了行。
  const source = selectedSources(selection);
  if (!source) return { error: "trace.changed" } as const;
  const { sheet, invalid } = source;
  const profile = sheet.traceProfiles?.find((p) => p.id === target?.id);
  if (target && profile?.open !== target.open) return { error: "trace.changed" } as const;
  const { reason, capture, duplicates, needed, free } = traceTarget(source, profile);
  if (reason) return { error: reason, needed, free } as const;
  const rows = [...source.rows.values()].filter((r) => !duplicates.has(r.rowId));
  const destination = profile ?? createProfile(sheetId, title);
  if (!destination) return { error: "trace.changed" } as const;
  if (profile?.open) {
    if (!capture || capture.channels !== profile.channels) return { error: "trace.changed" } as const;
    if (!capture.add(rows))
      return {
        error: capture.error === "budget" ? "trace.budget" : "trace.changed",
      } as const;
    openProfile(profile);
  } else {
    const { id, channels, config } = destination;
    const next = appendChannels(sheet, channels, rows, 1 + Math.max(-1, ...channels.map((c) => c.color)));
    const platform = useAppStore.getState().host?.platform ?? "browser";
    if (!traceBudget.reserve(id, traceReservation(config, next), platform))
      return { error: "trace.budget" } as const;
    // 预留交给同一 ID 的 Capture 接管。窗口未能挂载时释放预留。
    if (profile) {
      editProfile(id, { channels: next, open: true });
      openProfile({ ...profile, open: true });
    } else insertProfile(sheetId, { ...destination, channels: next });
    void waitForMount(selection, id, false).then((ready) => {
      if (!ready && !findCapture(sheetId, id)) traceBudget.release(id);
    });
  }
  return {
    name: destination.name,
    added: needed,
    invalid,
    duplicates: duplicates.size,
  };
}
