import { useCallback, useMemo, useState } from "react";
import type { RegisterRow } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { clampColumnWidth } from "./column-resize";
import type { ResizeCallbackData } from "./header-resize";
import type { useTableContributions } from "../hooks/useTableContributions";
import type { useTableSearch } from "../hooks/useTableSearch";
import type { useTableControls } from "../hooks/useTableControls";

export function useColumnLayout(
  tableControlsModel: ReturnType<typeof useTableControls>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { colWidthsRef, setColWidths, setSheetColumnWidths } = tableControlsModel;
  const { sheetId } = tableContributionsModel;
  const { rows } = tableSearchModel;
  /** 拖拽列宽回调：钳制到该列 minWidth 后写入本地 colWidths（拖拽过程实时生效）。 */
  const handleResize = useCallback(
    (key: React.Key) =>
      (_event: MouseEvent, data: ResizeCallbackData): void => {
        const columnKey = String(key);
        const next = {
          ...colWidthsRef.current,
          [columnKey]: clampColumnWidth(columnKey, data.size.width),
        };
        colWidthsRef.current = next;
        setColWidths(next);
      },
    [colWidthsRef, setColWidths],
  );

  /** 拖拽结束（mouseup）一次性提交到 store：workspace 变更 → 自动保存（IndexedDB）。
   *  提交 ref 镜像值，避免 setState 异步时序丢最后一段宽度；本表列宽只由本组件写入。
   *  工厂形式（与 handleResize 同款）：返回的回调在事件中才读 ref，避免 react-hooks/refs
   *  把「读 ref 的函数」当作 render 期直传（经 onHeaderCell 透传会被静态规则误报）。 */
  const makeCommitColWidths = useCallback(
    () => () => {
      setSheetColumnWidths(sheetId, colWidthsRef.current);
    },
    [colWidthsRef, setSheetColumnWidths, sheetId],
  );

  const [lastAddressSort, setLastAddressSort] = useState<{
    descending: boolean;
    orderedRows: ReadonlyArray<Pick<RegisterRow, "rowId" | "addressDraft">>;
  } | null>(null);
  // Undo, manual moves, and edits can change the order after a one-time sort.
  const addressDescending = useMemo(() => {
    if (!lastAddressSort || lastAddressSort.orderedRows.length !== rows.length) return null;
    const unchanged = rows.every((row, index) => {
      const previous = lastAddressSort.orderedRows[index];
      return previous?.rowId === row.rowId && previous.addressDraft === row.addressDraft;
    });
    return unchanged ? lastAddressSort.descending : null;
  }, [rows, lastAddressSort]);
  const sortByAddress = useCallback(() => {
    const descending = addressDescending === false;
    useAppStore.getState().sortRowsByAddress(sheetId, descending);
    const sheet = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === sheetId);
    if (sheet) {
      setLastAddressSort({
        descending,
        orderedRows: sheet.rows.map(({ rowId, addressDraft }) => ({
          rowId,
          addressDraft,
        })),
      });
    }
  }, [addressDescending, sheetId]);

  return { handleResize, sortByAddress, addressDescending, makeCommitColWidths };
}
