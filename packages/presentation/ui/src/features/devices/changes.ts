import {
  MAX_WORKSPACE_EXPANDED_ROWS,
  createEmptyRow,
  validateWorkspaceExpansion,
  type RegisterSheet,
  type RowId,
  type DeviceOverride,
  sameDevice,
} from "@mamep2026/domain";
import {
  withRowsPaused,
  revokeRows,
  applyDefinition,
  matchSheet,
  renumberRows,
  rowConfigChanged,
  snapshotSheet,
  pushEntry,
  type DeviceIndex,
  type DeviceItem,
  type MatchMode,
} from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import { lookup, type Entry } from "./state";

export function changeSheet(before: RegisterSheet, after: RegisterSheet) {
  const state = useAppStore.getState();
  if (!state.workspace.sheets.includes(before))
    throw Error("Table changed. Reopen the preview.");
  const workspace = {
    ...state.workspace,
    sheets: state.workspace.sheets.map((s) => (s === before ? after : s)),
    updatedAt: Date.now(),
  };
  if (!validateWorkspaceExpansion(workspace).ok)
    throw Error("Workspace row limit exceeded");
  revokeRows(changedRows([{ before, after }]));
  const history = pushEntry(state, {
    kind: "sheet",
    sheetId: before.sheetId,
    before: snapshotSheet(before),
    after: snapshotSheet(after),
  });
  useAppStore.setState({ ...history, workspace });
}
export function addItems(
  sheet: RegisterSheet,
  index: DeviceIndex,
  items: DeviceItem[],
  position?: number,
  replace?: RowId,
) {
  const state = useAppStore.getState();
  const current = state.workspace.sheets.find(
    (s) => s.sheetId === sheet.sheetId,
  );
  if (
    !current ||
    current.sheetId !==
      (state.activeSheetId ?? state.workspace.activeSheetId) ||
    lookup(current) !== index
  )
    throw Error("Table or device changed");
  const rows = current.rows.slice();
  const target = replace
    ? rows.findIndex((r) => r.rowId === replace)
    : (position ?? rows.length);
  if (target < 0) throw Error("Row removed");
  const count = items.reduce((sum, i) => sum + i.count, 0);
  if (count > MAX_WORKSPACE_EXPANDED_ROWS)
    throw Error("Workspace row limit exceeded");
  const next = items.map((item) =>
    applyDefinition(
      current,
      (replace ? rows[target] : undefined) ??
        createEmptyRow(current.type, current.addressLayout),
      item,
      index,
      state.dataTypeResolver,
    ),
  );
  rows.splice(target, replace ? 1 : 0, ...next);
  changeSheet(current, {
    ...current,
    rows: renumberRows(rows),
    updatedAt: Date.now(),
  });
  return next.map((r) => r.rowId);
}
export function preview(
  sheet: RegisterSheet,
  entry: Entry | undefined,
  mode: MatchMode,
  ids?: Set<string>,
  fields?: Map<string, Set<DeviceOverride>>,
) {
  const index = entry?.index(sheet);
  const after = matchSheet(
    sheet,
    index,
    useAppStore.getState().dataTypeResolver,
    mode,
    ids,
    fields,
  );
  return { before: sheet, after, index };
}
export function upgrade(entry: Entry) {
  const state = useAppStore.getState();
  return state.workspace.sheets
    .filter((s) => sameDevice(s.device, entry) && entry.types.includes(s.type))
    .map((s) => preview(s, entry, "upgrade"));
}
export type Change = ReturnType<typeof preview>;
export function changedRows(changes: Pick<Change, "before" | "after">[]) {
  const ids = new Set<RowId>();
  for (const { before, after } of changes) {
    const rows = new Map(after.rows.map((row) => [row.rowId, row]));
    for (const old of before.rows) {
      const current = rows.get(old.rowId);
      if (!current || rowConfigChanged(old, current)) ids.add(old.rowId);
    }
  }
  return ids;
}
export function applyUpdates(changes: Change[]) {
  if (!changes.length) return;
  const state = useAppStore.getState();
  const affected = new Set(changes.map((c) => c.before.sheetId));
  const sheets = state.workspace.sheets.map((sheet) => {
    const change = changes.find((c) => c.before.sheetId === sheet.sheetId);
    if (!change) return sheet;
    if (change.before !== sheet)
      throw Error("Table changed. Reopen the preview.");
    return change.after;
  });
  const workspace = { ...state.workspace, sheets, updatedAt: Date.now() };
  if (!validateWorkspaceExpansion(workspace).ok)
    throw Error("Workspace row limit exceeded");
  revokeRows(changedRows(changes));
  const keep = (entry: (typeof state.undoStack)[number]) =>
    !("sheetId" in entry && affected.has(entry.sheetId));
  useAppStore.setState({
    workspace,
    undoStack: state.undoStack.filter(keep),
    redoStack: state.redoStack.filter(keep),
  });
}
export function differences({ before, after, index }: Change) {
  const rows = before.rows.map((row, i) => {
    const next = after.rows[i] ?? row;
    const item = index?.byAddress.get(row.addressValue?.value ?? -1);
    const conflict =
      item && item.count !== row.registerCount && !next.definition?.id;
    const clear =
      next.registerCount !== row.registerCount ||
      next.addressValue?.value !== row.addressValue?.value;
    return {
      row,
      next,
      item,
      clear,
      conflict,
      changed:
        rowConfigChanged(row, next) ||
        row.name !== next.name ||
        row.definition?.id !== next.definition?.id ||
        row.definition?.unit !== next.definition?.unit ||
        row.registers?.some(
          (w, i) =>
            w.dataType !== next.registers?.[i]?.dataType ||
            w.name !== next.registers?.[i]?.name,
        ) === true ||
        JSON.stringify(row.bitNames) !== JSON.stringify(next.bitNames),
    };
  });
  return rows;
}

export function pauseForUpdate<T>(changes: Change[], apply: () => Promise<T>) {
  const ids = changedRows(changes);
  const { host } = useAppStore.getState();
  return withRowsPaused(ids, apply, async () => {
    const result = await host?.revokeDeviceRows?.([...ids]);
    if (result && !result.ok)
      throw Error(result.error.technicalMessage ?? result.error.code);
  });
}
