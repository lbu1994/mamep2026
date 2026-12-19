import { useEffect, useMemo, useRef } from "react";
import type { RowId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { readRowById, writeRowById } from "../rows/row-io";
import { isCommunicationAvailable } from "../../../host/communication-gate";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";
import type { useTableSelection } from "./useTableSelection";

export function useRowActions(
  tableSelectionModel: ReturnType<typeof useTableSelection>,
  tableControlsModel: ReturnType<typeof useTableControls>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { selectedRowIds, setSelectedRowIds, updateRow, recordManualResult, setPollingEnabled } =
    tableSelectionModel;
  const { setCellTarget, setMenuRowId } = tableControlsModel;
  const { host, sheetId } = tableContributionsModel;
  const { appendMessage, visibleRows } = tableSearchModel;
  const selectedIds = useMemo(() => new Set(selectedRowIds), [selectedRowIds]);

  /** 行级右键（仅首列抓手触发）：阻止默认菜单；目标行不在选中集合时先单选它，再由 Dropdown 弹出菜单。 */
  const handleRowContextMenu = (rowId: RowId, event: React.MouseEvent): void => {
    event.preventDefault();
    if (!selectedIds.has(rowId)) {
      setSelectedRowIds([rowId]);
    }
    setCellTarget(null);
    setMenuRowId(rowId);
  };

  /** 行级右键冒泡拦截：仅当单元格层未处理（非 drag 列）时 stopPropagation，
   * 阻止事件到达 Dropdown 的 contextMenu trigger——rc-trigger 会无条件 preventDefault，
   * 吞掉浏览器原生右键菜单；drag 列已在单元格层 preventDefault + 打开菜单（defaultPrevented=true），
   * 放行冒泡让 rc-trigger 记录鼠标点坐标（alignPoint 定位弹出层到右键位置）。 */
  const handleRowContextMenuBubble = (event: React.MouseEvent): void => {
    if (!event.defaultPrevented) {
      event.stopPropagation();
    }
  };

  // 行级 memo 下 <tr> 的事件闭包可能因 React.memo 跳渲染而滞后，
  // 通过 ref 始终指向最新处理器，避免陈旧闭包（与 keydownRef 同模式）。
  const rowHandlersRef = useRef<{
    onRowContextMenu: (rowId: RowId, event: React.MouseEvent) => void;
    onRowContextMenuBubble: (event: React.MouseEvent) => void;
  }>({
    onRowContextMenu: () => {},
    onRowContextMenuBubble: () => {},
  });
  useEffect(() => {
    rowHandlersRef.current = {
      onRowContextMenu: handleRowContextMenu,
      onRowContextMenuBubble: handleRowContextMenuBubble,
    };
  });

  const lastSelectedRowId =
    selectedRowIds.length > 0 ? (selectedRowIds[selectedRowIds.length - 1] ?? null) : null;

  /** 读取选中行（F8）：与 ReadCell 按钮同一路径（row-io.readRowById），逐行执行。 */
  const handleReadSelectedRows = (): void => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    for (const rowId of selectedRowIds) {
      void readRowById(host, rowId, { updateRow, recordManualResult });
    }
  };

  /** 写入选中行（Ctrl+Shift+Enter）：与 WriteCell 按钮同一路径（row-io.writeRowById）。 */
  const handleWriteSelectedRows = (): void => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    for (const rowId of selectedRowIds) {
      void writeRowById(host, sheetId, rowId, {
        updateRow,
        recordManualResult,
        appendMessage,
      });
    }
  };

  /** 轮询启停（Alt+P）：切换选中行的 WP（与 WP 开关同一 store 动作 setPollingEnabled）。 */
  const togglePollingSelected = (): void => {
    const state = useAppStore.getState();
    if (!isCommunicationAvailable(state.connectionState)) return;
    const sheet = state.workspace.sheets.find((sh) => sh.sheetId === sheetId);
    for (const rowId of selectedRowIds) {
      const row = sheet?.rows.find((r) => r.rowId === rowId);
      if (row !== undefined) {
        setPollingEnabled(rowId, !row.pollingEnabled);
      }
    }
  };

  /** 方向键移动选中行（↑/↓）：沿表格渲染行顺序把选中行替换为相邻行（轻量，替换单选）。 */
  const handleArrowMoveSelection = (delta: 1 | -1): void => {
    if (visibleRows.length === 0) return;
    const current =
      selectedRowIds.length > 0 ? (selectedRowIds[selectedRowIds.length - 1] ?? null) : null;
    const currentIndex = current !== null ? visibleRows.findIndex((r) => r.rowId === current) : -1;
    let nextIndex: number;
    if (currentIndex === -1) {
      nextIndex = delta === 1 ? 0 : visibleRows.length - 1;
    } else {
      nextIndex = Math.min(visibleRows.length - 1, Math.max(0, currentIndex + delta));
    }
    const nextRow = visibleRows[nextIndex];
    if (nextRow !== undefined) {
      setSelectedRowIds([nextRow.rowId]);
    }
  };

  return {
    rowHandlersRef,
    handleArrowMoveSelection,
    lastSelectedRowId,
    handleReadSelectedRows,
    handleWriteSelectedRows,
    togglePollingSelected,
    selectedIds,
  };
}
