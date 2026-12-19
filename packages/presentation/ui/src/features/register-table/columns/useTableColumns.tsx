import { useEffect, useMemo } from "react";
import type { ColumnType, ColumnsType } from "antd/es/table";
import type { RegisterRow } from "@mamep2026/domain";
import { applyColumnOrder } from "@mamep2026/register-table";
import { markUiStartup } from "../../../app/startup-marks";
import { clampColumnWidth } from "./column-resize";
import { TruncatedText } from "../../../shared/components/TruncatedText";
import { FIXED_WIDTH_COLUMNS, type ResizeHeaderCellProps } from "./header-resize";
import { GRIP_COLUMN_WIDTH } from "../shared/table-layout";
import type { useTableSearch } from "../hooks/useTableSearch";
import type { useTableControls } from "../hooks/useTableControls";
import type { useColumnLayout } from "./useColumnLayout";
import type { useColumnFit } from "./useColumnFit";

export function useTableColumns(
  columnFitModel: ReturnType<typeof useColumnFit>,
  tableControlsModel: ReturnType<typeof useTableControls>,
  columnLayoutModel: ReturnType<typeof useColumnLayout>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { baseColumns } = columnFitModel;
  const { columnOrder, colWidths, isMobileLayout, deferredCellRenderStore } = tableControlsModel;
  const { handleResize, sortByAddress, addressDescending, makeCommitColWidths } = columnLayoutModel;
  const { tableReady } = tableSearchModel;
  const columns = useMemo<ColumnsType<RegisterRow>>(
    () =>
      applyColumnOrder(baseColumns, columnOrder).map((col) => {
        const key = col.key !== undefined ? String(col.key) : undefined;
        const fixed = key !== undefined && FIXED_WIDTH_COLUMNS.has(key);
        // 窄屏（移动布局）**不做任何列固定**（用户决策）：
        // 固定列在多列间横滑时占用可视宽度、且与触摸横滑手势争抢，
        // 故移动端与桌面保持一致（都不固定）。
        const width =
          key && colWidths[key] !== undefined ? clampColumnWidth(key, colWidths[key]) : col.width;
        const onHeaderCell = (column: ColumnType<RegisterRow>): ResizeHeaderCellProps => {
          const headerWidth = column.width ?? width;
          const cellWidth = typeof headerWidth === "number" ? headerWidth : undefined;
          // 移动端禁用列宽调整（触摸下 mouse-only 手柄不可用且易误触）。
          const resizable = !fixed && cellWidth !== undefined && !isMobileLayout;
          const onResize =
            resizable && column.key !== undefined ? handleResize(column.key) : undefined;
          return {
            "data-column-key": String(column.key),
            ...(key === "address"
              ? ({
                  onClick: sortByAddress,
                  tabIndex: 0,
                  "aria-sort":
                    addressDescending === null
                      ? "none"
                      : addressDescending
                        ? "descending"
                        : "ascending",
                  onKeyDown: (event: React.KeyboardEvent<HTMLTableCellElement>) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      sortByAddress();
                    }
                  },
                } as const)
              : {}),
            ...(resizable ? { width: cellWidth } : {}),
            ...(onResize !== undefined ? { onResize } : {}),
            ...(resizable ? { onResizeEnd: makeCommitColWidths() } : {}),
          };
        };
        return {
          ...col,
          ...(width !== undefined && key !== "comment" ? { width } : {}),
          // 表头文字：仅被截断时悬停提示完整名称。包成元素后 rc-table 不再把字符串写入原生 title。
          ...(typeof col.title === "string" && col.title !== ""
            ? { title: <TruncatedText className="register-table__column-title" text={col.title} /> }
            : {}),
          onHeaderCell,
          onCell: (record, index) => ({
            ...col.onCell?.(record, index),
            "data-column-key": key,
          }),
        };
      }),
    [
      baseColumns,
      sortByAddress,
      addressDescending,
      colWidths,
      columnOrder,
      handleResize,
      makeCommitColWidths,
      isMobileLayout,
    ],
  );
  // 抓手列固定宽度，备注列弹性铺满，同时预留可扫读的文本宽度。
  const tableScrollWidth = columns.reduce(
    (width, column) =>
      width + (typeof column.width === "number" ? column.width : (colWidths.comment ?? 144)),
    GRIP_COLUMN_WIDTH,
  );
  useEffect(() => {
    if (!tableReady) return;
    // 先提交最终列宽，再分批恢复行控件，避免窄屏逐批加列导致整表横移。
    markUiStartup("table-columns-ready");
    deferredCellRenderStore.setScrolling(false);
  }, [tableReady, deferredCellRenderStore]);

  return { columns, tableScrollWidth };
}
