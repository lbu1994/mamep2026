import { useEffect, useRef } from "react";
import { useAppStore } from "../../../state/app-store";
import {
  isAnyModalOpen,
  isArrowNavigationBlocked,
  isTextInputTarget,
} from "../../../shared/keyboard/guards";
import { matchesShortcut, tableShortcut } from "../../../shared/keyboard/shortcuts";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";
import type { useTableSelection } from "./useTableSelection";
import type { useReadAll } from "./useReadAll";
import type { useRowActions } from "./useRowActions";
import type { useColumnFit } from "../columns/useColumnFit";

export function useEditShortcuts(
  rowActionsModel: ReturnType<typeof useRowActions>,
  tableSelectionModel: ReturnType<typeof useTableSelection>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { handleArrowMoveSelection, lastSelectedRowId } = rowActionsModel;
  const {
    selectedRowIds,
    deleteSelectedRows,
    moveSelectedRows,
    copySelectedRows,
    cutSelectedRows,
    pasteRows,
    insertRowAfter,
  } = tableSelectionModel;
  const { sheetId } = tableContributionsModel;
  const { addRow } = tableSearchModel;
  const editShortcut = (
    event: KeyboardEvent,
    target: EventTarget | null,
    store: ReturnType<typeof useAppStore.getState>,
  ) => {
    // 方向键行导航（↑/↓）：仅纯方向键（无修饰键），焦点在表格体内且非编辑态时移动选中行。
    const plainArrow = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    if (plainArrow && !isArrowNavigationBlocked(target)) {
      if (event.key === "ArrowUp") {
        event.preventDefault();
        handleArrowMoveSelection(-1);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        handleArrowMoveSelection(1);
        return;
      }
    }
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === "Delete") {
      if (selectedRowIds.length > 0) {
        event.preventDefault();
        deleteSelectedRows(sheetId);
      }
      return;
    }
    if (event.altKey && event.key === "ArrowUp") {
      event.preventDefault();
      moveSelectedRows(sheetId, "up");
      return;
    }
    if (event.altKey && event.key === "ArrowDown") {
      event.preventDefault();
      moveSelectedRows(sheetId, "down");
      return;
    }
    if (mod) {
      const key = event.key.toLowerCase();
      // 撤销/重做（TECH_DESIGN §24.4）：Ctrl+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做。
      // 与浏览器原生文本撤销区分：仅当焦点不在文本输入控件时触发（上方已守卫）。
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          store.redo();
        } else {
          store.undo();
        }
        return;
      }
      if (key === "y") {
        event.preventDefault();
        store.redo();
        return;
      }
      if (key === "c") {
        event.preventDefault();
        copySelectedRows(sheetId);
        return;
      }
      if (key === "x") {
        event.preventDefault();
        cutSelectedRows(sheetId);
        return;
      }
      if (key === "v") {
        event.preventDefault();
        void pasteRows(sheetId, lastSelectedRowId);
        return;
      }
      if (key === "i") {
        event.preventDefault();
        if (lastSelectedRowId !== null) {
          insertRowAfter(sheetId, lastSelectedRowId);
        } else {
          addRow(sheetId);
        }
        return;
      }
    }
  };
  return { editShortcut };
}

export function useTableKeyboard(
  tableControlsModel: ReturnType<typeof useTableControls>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  readAllModel: ReturnType<typeof useReadAll>,
  rowActionsModel: ReturnType<typeof useRowActions>,
  columnFitModel: ReturnType<typeof useColumnFit>,
  editShortcutsModel: ReturnType<typeof useEditShortcuts>,
) {
  const {
    openMenu,
    adjustOpen,
    flexRef,
    tableRef,
    tableKeyboardScrollRef,
    rowHeight,
    queueTableScrollRef,
    setCellTarget,
    setMenuRowId,
    readAllRunning,
  } = tableControlsModel;
  const { sheetId, communicationAvailable } = tableContributionsModel;
  const { handleCancelReadAll, handleReadAll } = readAllModel;
  const { handleReadSelectedRows, handleWriteSelectedRows, togglePollingSelected } =
    rowActionsModel;
  const { fitColumns } = columnFitModel;
  const { editShortcut } = editShortcutsModel;
  /**
   * 行级键盘：窗口级监听，仅在焦点不在单元格输入控件时触发（避免与单元格编辑/addressDraft 冲突），
   * 且仅作用于当前活动表（多标签页只响应一张表）。
   */
  const handleGlobalKeyDown = (event: KeyboardEvent): void => {
    // 弹窗打开时抑制快捷键（与 app 级 useGlobalShortcuts 同规则）：避免与弹窗内控件冲突。
    if (isAnyModalOpen() || openMenu || adjustOpen) return;
    // 活动表在事件回调时实时读取（不经响应式订阅）：多标签页下避免全部表因
    // activeSheetId 变化而重渲染（Tab 切换卡顿根因之一）。
    const store = useAppStore.getState();
    if (sheetId !== (store.activeSheetId ?? store.workspace.activeSheetId)) {
      return;
    }
    const target = event.target;
    // 仅忽略文本类编辑控件（单元格输入/备注/下拉/可编辑单元格非编辑态按钮），避免与编辑冲突；
    // 复选框/开关/按钮等选择控件不拦截快捷键（选中后可直接 Delete/Ctrl+C 等）。
    if (isTextInputTarget(target)) {
      return;
    }
    if (
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      (event.key === "PageUp" || event.key === "PageDown")
    ) {
      const targetNode = target instanceof Node ? target : null;
      const targetInTable = targetNode !== null && flexRef.current?.contains(targetNode) === true;
      const targetIsDocument = target === document.body || target === document.documentElement;
      const holder = flexRef.current?.querySelector<HTMLElement>(".ant-table-tbody-virtual-holder");
      const table = tableRef.current;
      if (
        (targetInTable || (targetIsDocument && tableKeyboardScrollRef.current)) &&
        holder !== null &&
        holder !== undefined &&
        table !== null
      ) {
        tableKeyboardScrollRef.current = true;
        const pageDistance = Math.max(rowHeight, holder.clientHeight - rowHeight);
        const direction = event.key === "PageDown" ? 1 : -1;
        if (queueTableScrollRef.current(direction * pageDistance)) {
          event.preventDefault();
          return;
        }
      }
    }
    if (event.key === "Escape") {
      setCellTarget(null);
      setMenuRowId(null);
      return;
    }
    // ---- 新增快捷键（PRD §8.3 P1，注册表驱动：keyboard/shortcuts.ts TABLE_SHORTCUTS）----
    if (matchesShortcut(event, tableShortcut("readAll").combo)) {
      event.preventDefault();
      if (readAllRunning) {
        handleCancelReadAll();
      } else if (communicationAvailable) {
        void handleReadAll();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("readSelected").combo)) {
      event.preventDefault();
      if (communicationAvailable) {
        handleReadSelectedRows();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("writeSelected").combo)) {
      event.preventDefault();
      if (communicationAvailable) {
        handleWriteSelectedRows();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("togglePolling").combo)) {
      event.preventDefault();
      if (communicationAvailable) {
        togglePollingSelected();
      }
      return;
    }
    if (matchesShortcut(event, tableShortcut("restoreColumnLayout").combo)) {
      event.preventDefault();
      fitColumns();
      return;
    }
    editShortcut(event, target, store);
  };

  // 通过 ref 读取最新 handler：每次渲染后在 effect 中更新，窗口监听只绑定一次。
  const keydownRef = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keydownRef.current = handleGlobalKeyDown;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      keydownRef.current(event);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
