import type { RegisterRow, RowId, SheetId, TraceProfile } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { available, CHANNEL_LIMIT, matches } from "./trace-availability";
import { fullDesk, MAX_TRACE_PROFILES } from "./studio/registry";
import { findCapture } from "./studio/protection";

export interface TraceSelection {
  workspaceId: string;
  sheetId: SheetId;
  ids: ReadonlySet<RowId>;
}

export function selectedSources({ workspaceId, sheetId, ids }: TraceSelection) {
  const state = useAppStore.getState();
  const sheet = state.workspace.sheets.find((s) => s.sheetId === sheetId);
  if (
    !sheet ||
    state.workspace.workspaceId !== workspaceId ||
    (state.activeSheetId ?? state.workspace.activeSheetId) !== sheetId ||
    state.unavailablePluginSheetIds.has(sheetId)
  )
    return;
  const rows = new Map<string, RegisterRow>();
  let found = 0;
  for (const row of sheet.rows) {
    if (!ids.has(row.rowId)) continue;
    found++;
    if (available(sheet, row, state.dataTypeResolver)) rows.set(row.rowId, row);
  }
  if (found !== ids.size) return;
  return { sheet, rows, invalid: found - rows.size, full: fullDesk(state) };
}

export function traceTarget(source: NonNullable<ReturnType<typeof selectedSources>>, profile?: TraceProfile) {
  const { sheet, rows, full } = source;
  const channels = profile?.channels ?? [];
  const duplicates = new Set<string>();
  for (const channel of channels) {
    if (matches(channel, rows.get(channel.rowId))) duplicates.add(channel.rowId);
  }
  const needed = rows.size - duplicates.size;
  const free = CHANNEL_LIMIT - channels.length;
  const capture = profile?.open ? findCapture(sheet.sheetId, profile.id) : undefined;
  function reason() {
    if (!rows.size) return "trace.unsupportedRows";
    if (!needed) return "trace.alreadyAdded";
    if (capture?.trigger.locked) return "trace.triggerLocked";
    if (!free) return "trace.fullChannels";
    if (needed > free) return "trace.insufficient";
    if (!profile?.open && full) return "trace.windowLimit";
    if (!profile && (sheet.traceProfiles?.length ?? 0) >= MAX_TRACE_PROFILES) return "trace.profileLimit";
    return null;
  }
  return { reason: reason(), duplicates, needed, free, capture };
}
