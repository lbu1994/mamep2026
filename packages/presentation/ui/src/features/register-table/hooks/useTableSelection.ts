import { useCallback, useLayoutEffect } from "react";
import type { RegisterRow } from "@mamep2026/domain";
import { isVirtualRow } from "../rows/tree-rows";
import { useAppStore } from "../../../state/app-store";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";

export function useTableSelection(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { t, sheetId } = tableContributionsModel;
  const { searchResult } = tableSearchModel;
  const selectedRowIds = useAppStore((s) => s.selectedRowIds);
  const setSelectedRowIds = useAppStore((s) => s.setSelectedRowIds);
  // Table 为整表生成选择属性；列宽、视口高度变化时复用已有的行标签。
  const getCheckboxProps = useCallback(
    (row: RegisterRow) => ({
      disabled: isVirtualRow(row),
      "aria-label": t("table.dragHandle", { row: row.order }),
    }),
    [t],
  );
  useLayoutEffect(() => {
    if (!searchResult || !selectedRowIds.length) return;
    const state = useAppStore.getState();
    if ((state.activeSheetId ?? state.workspace.activeSheetId) !== sheetId) return;
    const visibleIds = new Set(searchResult.rows.map((row) => row.rowId));
    const selection = selectedRowIds.filter((id) => visibleIds.has(id));
    if (selection.length !== selectedRowIds.length) setSelectedRowIds(selection);
  }, [searchResult, selectedRowIds, setSelectedRowIds, sheetId]);
  const insertRowAfter = useAppStore((s) => s.insertRowAfter);
  const insertRowBefore = useAppStore((s) => s.insertRowBefore);
  const moveSelectedRows = useAppStore((s) => s.moveSelectedRows);
  const deleteSelectedRows = useAppStore((s) => s.deleteSelectedRows);
  const copySelectedRows = useAppStore((s) => s.copySelectedRows);
  const cutSelectedRows = useAppStore((s) => s.cutSelectedRows);
  const pasteRows = useAppStore((s) => s.pasteRows);
  // 键盘读写选中行/轮询启停（PRD §8.3 P1）依赖的单行读/写/轮询动作。
  const updateRow = useAppStore((s) => s.updateRow);
  const recordManualResult = useAppStore((s) => s.recordManualResult);
  const setPollingEnabled = useAppStore((s) => s.setPollingEnabled);
  // 撤销/重做（TECH_DESIGN §24.4）：canUndo/canRedo 由历史栈长度派生（按钮禁用态）。
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const canUndo = useAppStore((s) => s.undoStack.length > 0);
  const canRedo = useAppStore((s) => s.redoStack.length > 0);

  return {
    selectedRowIds,
    setSelectedRowIds,
    getCheckboxProps,
    updateRow,
    recordManualResult,
    setPollingEnabled,
    insertRowBefore,
    insertRowAfter,
    moveSelectedRows,
    copySelectedRows,
    cutSelectedRows,
    pasteRows,
    deleteSelectedRows,
    canUndo,
    undo,
    canRedo,
    redo,
  };
}
