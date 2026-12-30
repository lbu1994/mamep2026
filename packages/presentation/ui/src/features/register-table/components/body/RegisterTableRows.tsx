import {useEffect,useRef} from "react";
import {useDevices} from "../../../devices/state";
import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import Empty from "antd/es/empty";
import Table from "antd/es/table";
import { HolderOutlined, PlusOutlined } from "@ant-design/icons";
import type { RegisterRow, RowId } from "@mamep2026/domain";
import { isVirtualBitRow, isVirtualChildRow, isVirtualRow } from "../../rows/tree-rows";
import { RowGrip } from "../../rows/RowGrip";
import { HeaderCell } from "./RegisterTableHeader";
import type { MemoTableRowProps } from "../../rows/row-style";
import {
  FALLBACK_VIRTUAL_HEIGHT,
  GRIP_COLUMN_WIDTH,
  type RegisterTableVirtualProps,
} from "../../shared/table-layout";
import type { useRegisterTable } from "../../hooks/useRegisterTable";

type TableRow = RegisterRow & { children?: TableRow[] };

export function RegisterTableRows({ model }: { model: ReturnType<typeof useRegisterTable> }) {
  const { tableRef, rowHeight, isMobileLayout } = model.tableControlsModel;
  const { columns, tableScrollWidth } = model.tableColumnsModel;
  const {
    visibleRows,
    searchResult,
    searchExpandedKeys,
    expandedKeys,
    setSearchExpandedKeys,
    setExpandedKeys,
    virtualScrollingEnabled,
    rows,
    virtualScrollThreshold,
    query,
    handleAddRow,
  } = model.tableSearchModel;
  const { tableBodyHeight } = model.tableHeightModel;
  const { selectionMenu } = model.actionMenuModel;
  const { selectedRowIds, setSelectedRowIds, getCheckboxProps } = model.tableSelectionModel;
  const { rowHandlersRef } = model.rowActionsModel;
  const { ColumnDragHeader } = model.tableDragModel;
  const { MemoRow, columnOrderSignature } = model.tableRowModel;
  const { t } = model.tableContributionsModel;
  useDeviceLocation(model);
  const expanded = searchResult ? (searchExpandedKeys ?? searchResult.expandedKeys) : expandedKeys;
  // 虚拟表 DOM 末行随滚动变化，只给最后一条实际展开的记录留出悬浮按钮的滚动余量。
  let lastRow: TableRow | undefined = visibleRows.at(-1);
  while (lastRow?.children?.length && expanded.includes(lastRow.rowId)) {
    lastRow = lastRow.children.at(-1);
  }
  return (
    <Table<RegisterRow>
      ref={tableRef}
      size="small"
      rowKey="rowId"
      columns={columns}
      dataSource={visibleRows}
      expandable={{
        expandedRowKeys: expanded,
        onExpandedRowsChange: searchResult ? setSearchExpandedKeys : setExpandedKeys,
      }}
      pagination={false}
      style={{
        ...(tableBodyHeight > 0 || virtualScrollingEnabled ? { flex: 1, minHeight: 0 } : {}),
      }}
      rowClassName={(record, index) => {
        const style = isVirtualBitRow(record)
          ? "register-table__row--bit"
          : isVirtualChildRow(record)
            ? "register-table__row--child"
            : index % 2 === 1
              ? "register-table__row--striped"
              : "";
        return record === lastRow ? style + " register-table__row--last" : style;
      }}
      // antd v6 Virtual BodyGrid 支持先扁平化 tree children，再渲染可见行。
      virtual={virtualScrollingEnabled}
      {...(tableBodyHeight > 0 || rows.length > virtualScrollThreshold
        ? ({
            listItemHeight: rowHeight,
          } as RegisterTableVirtualProps)
        : {})}
      scroll={{
        x: tableScrollWidth,
        // 虚拟表 scroll.y 必须为数字：隐藏未测量表（tableBodyHeight=0）用兜底高度，
        // 显示后由 ResizeObserver 校正。否则 rc-table 虚拟渲染失败（0 行 + 报错复现）。
        ...(tableBodyHeight > 0 || rows.length > virtualScrollThreshold
          ? {
              y: tableBodyHeight > 0 ? tableBodyHeight : FALLBACK_VIRTUAL_HEIGHT,
            }
          : {}),
      }}
      rowSelection={{
        columnWidth: GRIP_COLUMN_WIDTH,
        columnTitle: (selection) => (
          <Dropdown trigger={["contextMenu"]} menu={selectionMenu}>
            <span className="register-table__grip-heading">
              <HolderOutlined aria-hidden />
              {selection}
            </span>
          </Dropdown>
        ),
        selectedRowKeys: selectedRowIds,
        onChange: (keys) => setSelectedRowIds(keys.map((k) => String(k)) as RowId[]),
        // 虚拟子行/位明细行：不可多选（复选框禁用）。
        onCell: (row) => ({
          onContextMenu: isVirtualRow(row)
            ? undefined
            : (event) => rowHandlersRef.current.onRowContextMenu(row.rowId, event),
        }),
        getCheckboxProps,
        renderCell: (_checked, row, _index, originNode) =>
          isVirtualRow(row) ? null : <RowGrip>{originNode}</RowGrip>,
      }}
      components={{
        // 窄屏不支持列拖拽或手动调宽，原生表头仍接收地址排序事件。
        ...(!isMobileLayout && {
          header: { wrapper: ColumnDragHeader, cell: HeaderCell },
        }),
        body: { row: MemoRow },
      }}
      onRow={(record, index = 0): MemoTableRowProps => ({
        // 行级右键冒泡拦截：非 drag 列 stopPropagation 保留系统右键菜单（见 handleRowContextMenuBubble）。
        onContextMenu: (event) => rowHandlersRef.current.onRowContextMenuBubble(event),
        _record: record,
        _index: index,
        _selection: selectedRowIds,
        _colOrder: columnOrderSignature,
      })}
      locale={{
        selectionAll: t("table.selectAllRows"),
        selectInvert: t("table.invertRows"),
        selectNone: t("table.clearSelection"),
        emptyText: query ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("table.noSearchResults")} />
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <>
                <div>{t("table.emptySheet")}</div>
                <div
                  style={{
                    color: "var(--ant-color-text-tertiary)",
                    fontSize: 12,
                  }}
                >
                  {t("table.emptySheetHint")}
                </div>
              </>
            }
          >
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={handleAddRow}>
              {t("table.addRow")}
            </Button>
          </Empty>
        ),
      }}
    />
  );
}

function useDeviceLocation(model: ReturnType<typeof useRegisterTable>) {
  const { tableRef } = model.tableControlsModel;
  const { sheetId } = model.tableContributionsModel;
  const { query, changeSearch, rows } = model.tableSearchModel;
  const locate = useDevices((s) => s.locate?.sheetId === sheetId ? s.locate : undefined);
  const previous = useRef(rows);
  useEffect(() => {
    const before = previous.current;
    previous.current = rows;
    const table = tableRef.current;
    if (!table || (!locate && (rows === before || !useDevices.getState().indexes.has(sheetId)))) return;
    if (locate && query) {
      changeSearch("");
      return;
    }
    if (locate) {
      const key = locate.rows[0];
      if (key && rows.some((r) => r.rowId === key)) table.scrollTo({ key });
      useDevices.setState({ locate: undefined });
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ids = new Set<string>(locate?.rows);
    if (!locate && rows.length === before.length) {
      rows.forEach((row, i) => {
        if (row.definition?.id && row.definition.id !== before[i]?.definition?.id) ids.add(row.rowId);
      });
    }
    if (!ids.size) return;
    requestAnimationFrame(() => {
      for (const row of table.nativeElement.querySelectorAll<HTMLElement>("[data-row-key]")) {
        if (!ids.has(row.dataset.rowKey ?? "")) continue;
        row.classList.add("device-flash");
        row.addEventListener("animationend", () => row.classList.remove("device-flash"), { once: true });
      }
    });
  }, [rows, tableRef, locate, query, changeSearch, sheetId]);
}
