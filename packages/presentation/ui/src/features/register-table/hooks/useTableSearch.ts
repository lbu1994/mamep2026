import { useCallback, useEffect, useMemo, useState } from "react";
import { buildTreeRows, isVirtualRow, type TreeRow } from "../rows/tree-rows";
import { searchRegisterRows } from "../components/register-search";
import { useAppStore } from "../../../state/app-store";
import { useAfterFirstPaint } from "../../../app/after-first-paint";
import { scheduleAfterInput } from "../editing/defer-user-commit";
import { markUiStartup } from "../../../app/startup-marks";
import type { MenuCommand } from "../../plugin/plugin-registries";
import { requestRouteForToolbarAction, sheetRouteError } from "../../../host/request-route";
import { runPluginToolbarAction } from "../../plugin/plugin-toolbar-actions";
import { isCommunicationAvailable } from "../../../host/communication-gate";
import { VIRTUAL_SCROLL_THRESHOLD, DIRECT_RENDER_VIRTUAL_THRESHOLD } from "../shared/table-layout";
import type { useTableContributions } from "./useTableContributions";

export function useTableSearch(tableContributionsModel: ReturnType<typeof useTableContributions>) {
  const {
    sheetId,
    deferBody,
    host,
    sheetWritable,
    pluginAlias,
    addressAliasHandlers,
  } = tableContributionsModel;
  const cellValidationErrors = useAppStore((s) => s.cellValidationErrors);
  const rows = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.rows ?? [],
  );
  // 工具栏先提交，表格主体在下一帧挂载：两部分的 React commit 分开，
  // 但 store 中始终使用完整工作区，不产生“部分行被编辑/保存”的中间事实。
  const stagedTableReady = useAfterFirstPaint(true);
  const tableReady = !deferBody || stagedTableReady;
  useEffect(() => {
    if (tableReady) markUiStartup("table-ready");
  }, [tableReady]);
  // 范围行树形数据：registerCount>1 的行带 children（虚拟子行，只读展示）。
  const addressLayout = useAppStore(
    (s) => s.workspace.sheets.find((sh) => sh.sheetId === sheetId)?.addressLayout,
  );
  const treeRows = useMemo(() => buildTreeRows(rows, addressLayout), [rows, addressLayout]);
  const [searchText, setSearchText] = useState("");
  const query = searchText.trim().toLowerCase();
  const aliasText = useCallback(
    (row: TreeRow): string | undefined => {
      if (
        pluginAlias === undefined ||
        addressAliasHandlers === null ||
        isVirtualRow(row) ||
        row.registerCount !== 1 ||
        row.addressValue === null
      )
        return undefined;
      const result = addressAliasHandlers.format(row.addressValue.value, {
        bits: addressLayout?.bits ?? 16,
      });
      return result.ok ? result.value : undefined;
    },
    [pluginAlias, addressAliasHandlers, addressLayout],
  );
  const searchResult = useMemo(
    () =>
      query && treeRows.ok
        ? searchRegisterRows(treeRows.value, query, aliasText)
        : null,
    [treeRows, query, aliasText],
  );
  const visibleRows = searchResult?.rows ?? (treeRows.ok ? treeRows.value : []);
  const [expandedKeys, setExpandedKeys] = useState<readonly React.Key[]>([]);
  const [searchExpandedKeys, setSearchExpandedKeys] = useState<readonly React.Key[] | null>(null);
  const changeSearch = (value: string): void => {
    setSearchText(value);
    setSearchExpandedKeys(null);
  };
  // 本表最大行号（No 列宽度自适应）：No 列内容 = antd 树形展开图标 +
  // 行号，虚拟表列宽须静态确定，故按最大行号位数计算列宽（见 no-column-width.ts）。
  // 虚拟子行在 No 列渲染 null，不计入；rows 为父行集合。
  const maxOrder = useMemo(() => rows.reduce((max, row) => Math.max(max, row.order), 0), [rows]);
  /**
   * 大表统一启用 antd 虚拟渲染。
   * antd v6 Virtual BodyGrid 会先按 expandedKeys 扁平化 tree children，
   * 因此范围行/位明细不必再整体关闭 virtual；派生行仍排除拖拽/多选。
   */
  const virtualScrollThreshold = deferBody
    ? VIRTUAL_SCROLL_THRESHOLD
    : DIRECT_RENDER_VIRTUAL_THRESHOLD;
  const virtualScrollingEnabled = rows.length > virtualScrollThreshold;
  const addRow = useAppStore((s) => s.addRow);
  const handleAddRow = useCallback((): void => {
    // 1000 行表的快照、重编号和整表订阅更新不占用按钮点击事件；连续点击仍按
    // 宏任务顺序追加，Store 在每次提交时读取最新行集合。
    scheduleAfterInput(() => addRow(sheetId));
  }, [addRow, sheetId]);
  const appendMessage = useAppStore((s) => s.appendMessage);
  const handlePluginToolbarAction = useCallback(
    (action: { pluginId: string; payload: MenuCommand }) => {
      const state = useAppStore.getState();
      if (
        !host ||
        !isCommunicationAvailable(state.connectionState) ||
        state.activeSheetId !== sheetId ||
        state.unavailablePluginSheetIds.has(sheetId)
      )
        return;
      const sheet = state.workspace.sheets.find((item) => item.sheetId === sheetId);
      if (
        !sheet?.open ||
        !host.pluginRegistry.canExecuteCommand(action.pluginId, action.payload.id, sheet.type)
      )
        return;
      if (
        action.payload.scope === "table" &&
        (sheetRouteError(host, sheet) || (action.payload.operation === "write" && !sheetWritable))
      )
        return;
      const route = requestRouteForToolbarAction(host, sheet, action.payload);
      if (!route.protocol) return;
      void runPluginToolbarAction(host, action.pluginId, action.payload.id, {
        invocation: { sheetType: sheet.type, route },
        appendMessage,
      });
    },
    [appendMessage, host, sheetId, sheetWritable],
  );

  return {
    rows,
    query,
    visibleRows,
    searchText,
    changeSearch,
    searchResult,
    searchExpandedKeys,
    expandedKeys,
    setSearchExpandedKeys,
    setExpandedKeys,
    virtualScrollingEnabled,
    virtualScrollThreshold,
    handleAddRow,
    treeRows,
    tableReady,
    appendMessage,
    maxOrder,
    addressLayout,
    cellValidationErrors,
    addRow,
    handlePluginToolbarAction,
  };
}
