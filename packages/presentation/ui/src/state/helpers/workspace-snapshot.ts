import { declaresScalarType } from "@mamep2026/domain";
import type { RegisterSheet, SheetId, Workspace } from "@mamep2026/domain";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import { retargetRowDataType, retargetScalarRow } from "@mamep2026/register-table";
import {
  applySheetSnapshot,
  sheetFromSnapshot,
  type SheetEditSnapshot,
  type UndoEntry,
} from "@mamep2026/register-table";
import { findSheetById } from "./row-edit";

/** 活动表修复：activeSheetId 指向**不存在或未打开**的表时回退到首个打开的表。
 *  起要求目标表已打开：未打开的表不出现在 Tab 栏，指针落在它上面会让界面卡在
 * 「没有打开的表」空态（导入 / 外部编辑工作区文件 / 插件卸载均可能造出这种指针）。 */
export function fixActiveSheetId(
  sheets: RegisterSheet[],
  activeSheetId: SheetId | null,
): SheetId | null {
  if (activeSheetId !== null && sheets.some((s) => s.sheetId === activeSheetId && s.open)) {
    return activeSheetId;
  }
  return sheets.find((s) => s.open)?.sheetId ?? null;
}

/**
 * 撤销/重做应用表快照后，把「快照恢复的 Type」与「未回退的运行时文本」对齐。
 * `cellText` 属运行时字段（§24.4 不随撤销回退），若快照恢复的 `dataType` 与当前不同，
 * 必须按「现类型解析现文本 → 恢复类型格式化」刷新，否则会残留「类型 A + 文本 B」
 * （并发作写入时按新类型解析旧文本的隐患）。
 */
function retargetSnapshotRowTypes(
  liveSheet: RegisterSheet,
  restored: RegisterSheet,
  resolver: DataTypeResolver,
): RegisterSheet {
  const liveRows = new Map(liveSheet.rows.map((row) => [row.rowId, row]));
  let changed = false;
  const rows = restored.rows.map((row) => {
    const live = liveRows.get(row.rowId);
    if (live === undefined || live.dataType === row.dataType) return row;
    changed = true;
    if (restored.addressLayout?.scalarTypes) {
      if (!declaresScalarType(restored.addressLayout, row.dataType)) return row;
      const retargeted = retargetScalarRow(
        { ...row, dataType: live.dataType, cellText: live.cellText },
        row.dataType,
        restored.addressLayout,
        resolver,
      );
      return { ...row, cellText: retargeted.cellText };
    }
    return retargetRowDataType(
      { ...row, dataType: live.dataType, cellText: live.cellText },
      row.dataType,
      resolver,
    );
  });
  return changed ? { ...restored, rows } : restored;
}

/** 把表编辑快照应用到工作区：表存在→恢复结构（并同步 Type ↔ 文本）；
 *  不存在→重建并放回原 order 位置。 */
export function applySheetSnapshotToWorkspace(
  workspace: Workspace,
  sheetId: SheetId,
  snapshot: SheetEditSnapshot,
  resolver: DataTypeResolver,
): { workspace: Workspace; activeSheetId: SheetId | null } {
  const existing = workspace.sheets.find((s) => s.sheetId === sheetId);
  const sheets =
    existing === undefined
      ? [...workspace.sheets, sheetFromSnapshot(snapshot)].sort((a, b) => a.order - b.order)
      : workspace.sheets.map((s) =>
          s.sheetId === sheetId
            ? retargetSnapshotRowTypes(s, applySheetSnapshot(s, snapshot), resolver)
            : s,
        );
  return {
    workspace: { ...workspace, sheets, updatedAt: Date.now() },
    activeSheetId: fixActiveSheetId(sheets, workspace.activeSheetId),
  };
}

type SheetRemoval = NonNullable<Extract<UndoEntry, { kind: "sheet" }>["removal"]>;

/** Record the removed sheet and selection so undo can restore even the last sheet. */
export function removeSheetFromWorkspace(
  workspace: Workspace,
  sheetId: SheetId,
  saved?: SheetRemoval,
): {
  workspace: Workspace;
  activeSheetId: SheetId | null;
  removal: SheetRemoval;
} {
  const original = findSheetById(workspace, sheetId);
  if (original === undefined) throw new Error("Cannot remove a missing sheet.");
  const sheets = workspace.sheets.filter((sheet) => sheet.sheetId !== sheetId);
  const activeSheetId = fixActiveSheetId(
    sheets,
    saved === undefined ? workspace.activeSheetId : saved.activeAfter,
  );
  const removal = saved ? { ...saved, original } : {
    original,
    index: workspace.sheets.indexOf(original),
    activeBefore: workspace.activeSheetId,
    activeAfter: activeSheetId,
  };
  return {
    workspace: {
      ...workspace,
      sheets,
      activeSheetId,
      updatedAt: Date.now(),
    },
    activeSheetId,
    removal,
  };
}

/** Restore the original sheet at its previous position. */
export function restoreRemovedSheet(
  workspace: Workspace,
  removal: SheetRemoval,
): { workspace: Workspace; activeSheetId: SheetId | null } {
  const sheets = workspace.sheets.filter(
    (sheet) => sheet.sheetId !== removal.original.sheetId,
  );
  sheets.splice(removal.index, 0, removal.original);
  const activeSheetId =
    removal.activeBefore === null ? null : fixActiveSheetId(sheets, removal.activeBefore);
  return {
    workspace: { ...workspace, sheets, activeSheetId, updatedAt: Date.now() },
    activeSheetId,
  };
}

/** 按 sheetId 顺序重排表（撤销/重做表顺序移动）；不在顺序里的表追加末尾。 */
export function reorderSheetsInWorkspace(
  workspace: Workspace,
  order: readonly SheetId[],
): Workspace {
  const byId = new Map(workspace.sheets.map((s) => [s.sheetId, s]));
  const ordered = order
    .map((id) => byId.get(id))
    .filter((s): s is RegisterSheet => s !== undefined);
  const remaining = workspace.sheets.filter((s) => !order.includes(s.sheetId));
  const sheets = [
    ...ordered.map((s, index) => ({ ...s, order: index })),
    ...remaining.map((s, index) => ({ ...s, order: ordered.length + index })),
  ];
  return { ...workspace, sheets, updatedAt: Date.now() };
}
