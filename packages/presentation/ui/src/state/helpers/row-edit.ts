import type {
  MamepError,
  RegisterRow,
  RegisterSheet,
  RowId,
  SheetId,
  Workspace,
} from "@mamep2026/domain";
import { pushEntry, snapshotSheet, type SheetEditSnapshot } from "@mamep2026/register-table";
import type { AppStoreState } from "../app-store-types";

// ---- 撤销/重做辅助（工作区级应用逻辑，TECH_DESIGN §24.4）----

/** 取指定表；不存在返回 undefined。 */
export function findSheetById(workspace: Workspace, sheetId: SheetId): RegisterSheet | undefined {
  return workspace.sheets.find((s) => s.sheetId === sheetId);
}

/** 入栈一个「表内容」撤销条目（新编辑自动清空重做栈，见 pushEntry）。 */
export function pushSheetEntry(
  get: () => AppStoreState,
  set: (partial: Partial<AppStoreState>) => void,
  sheetId: SheetId,
  before: SheetEditSnapshot | null,
  after: SheetEditSnapshot | null,
): void {
  const state = get();
  const next = pushEntry(
    { undoStack: state.undoStack, redoStack: state.redoStack },
    { kind: "sheet", sheetId, before, after },
  );
  set({ undoStack: next.undoStack, redoStack: next.redoStack });
}

/** 入栈一个「表顺序重排」撤销条目。 */
export function pushReorderEntry(
  get: () => AppStoreState,
  set: (partial: Partial<AppStoreState>) => void,
  before: SheetId[],
  after: SheetId[],
): void {
  const state = get();
  const next = pushEntry(
    { undoStack: state.undoStack, redoStack: state.redoStack },
    { kind: "sheets-reorder", before, after },
  );
  set({ undoStack: next.undoStack, redoStack: next.redoStack });
}

/**
 * 行字段编辑事务（可撤销）：捕获编辑前表快照 → 应用 updater → 捕获编辑后快照 → 入栈。
 * 仅用于结构化编辑字段（Name/Comment/WP 等）；读值/Data 文本等运行时更新不走此路径。
 */
export function commitRowEdit(
  get: () => AppStoreState,
  set: (partial: Partial<AppStoreState>) => void,
  rowId: RowId,
  updater: (row: RegisterRow) => RegisterRow,
): void {
  const state = get();
  const sheet = state.workspace.sheets.find((s) => s.rows.some((r) => r.rowId === rowId));
  const row = sheet?.rows.find((r) => r.rowId === rowId);
  if (row === undefined || sheet === undefined) return;
  const before = snapshotSheet(sheet);
  get().updateRow(rowId, updater);
  const afterSheet = findSheetById(get().workspace, sheet.sheetId);
  if (afterSheet !== undefined) {
    pushSheetEntry(get, set, sheet.sheetId, before, snapshotSheet(afterSheet));
  }
}

export function rowNotFoundError(): MamepError {
  return {
    code: "ROW_NOT_FOUND",
    category: "validation",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.rowNotFound",
    technicalMessage: "row not found",
  };
}

export function addressAliasUnavailableError(aliasId: string): MamepError {
  return {
    code: "ADDRESS_ALIAS_UNAVAILABLE",
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginRuntimeNotAvailable",
    technicalMessage: `address alias is not registered: ${aliasId}`,
  };
}
