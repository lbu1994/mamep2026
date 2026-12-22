import {RegisterInfo} from "../../devices/RegisterInfo";
import { useMemo } from "react";
import type { ColumnType } from "antd/es/table";
import type { RegisterRow } from "@mamep2026/domain";
import { isVirtualBitRow, isVirtualChildRow, isVirtualRow } from "../rows/tree-rows";
import { computeNoColumnWidth } from "./no-column-width";
import { NoCell, NameCell, AddressAliasCell } from "../cells/AddressCell";
import { DeferredCellLabel } from "../cells/DeferredCellLabel";
import { ChildNameCell } from "../cells/ChildCells";
import { BitNameCell } from "../cells/BitCells";
import type { useTableContributions } from "../hooks/useTableContributions";
import type { useTableSearch } from "../hooks/useTableSearch";
import type { useTableSettings } from "../hooks/useTableSettings";

export function useIdentityColumns(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
  tableSettingsModel: ReturnType<typeof useTableSettings>,
) {
  const { t, tableTypeTitle, sheetWritable, pluginAlias, addressAliasHandlers, addressAliasTitle } =
    tableContributionsModel;
  const { maxOrder, addressLayout } = tableSearchModel;
  const { registerRadix } = tableSettingsModel;
  const identityColumns = useMemo<ColumnType<RegisterRow>[]>(
    () =>
      [
        {
          title: t("table.no"),
          key: "no",
          // 宽度自适应：No 单元格 = antd 树形展开图标（范围行「加号按钮」）
          // + 行号，按本表最大行号位数计算，保证单行完整显示（固定宽 40 时两位数换行撑高行）。
          // 仍属 FIXED_WIDTH_COLUMNS：不可表头拖拽。
          width: computeNoColumnWidth(maxOrder),
          align: "center",
          className: "register-table__cell--no",
          render: (_, row) =>
            isVirtualRow(row) ? null : <NoCell order={row.order} />,
        },
        {
          title: t("table.name"),
          key: "name",
          width: 150,
          className: "register-table__cell--label",
          // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
          ellipsis: true,
          render: (_, row) => {
            return (
              <DeferredCellLabel
                row={row}
                column="name"
                radix={registerRadix}
                tableType={tableTypeTitle}
              >
                {(ariaLabel) => {
                  const name = isVirtualBitRow(row) ? (
                    <BitNameCell row={row} writable={sheetWritable} ariaLabel={ariaLabel} />
                  ) : isVirtualChildRow(row) ? (
                    <ChildNameCell row={row} ariaLabel={ariaLabel} />
                  ) : (
                    <NameCell rowId={row.rowId} name={row.name} ariaLabel={ariaLabel} />
                  );
                  const { unit, originalType, overrides } = row.definition ?? {};
                  const showUnit = unit && !isVirtualBitRow(row);
                  const info=!!row.definition?.id&&!isVirtualRow(row);
                  if (!info&&!showUnit && !originalType && !overrides?.length) return name;
                  return (
                    <div className="register-table__device-label" title={row.name}>
                      {name}
                      {showUnit && <small title={unit}> ({unit})</small>}
                      {originalType && <small title={originalType}> ⚠ {originalType}</small>}
                      {info?<RegisterInfo row={row}/>:!!overrides?.length && <strong title={overrides.join(", ")}> *</strong>}
                    </div>
                  );
                }}
              </DeferredCellLabel>
            );
          },
        },
        ...(pluginAlias !== undefined && addressAliasHandlers !== null
          ? [
              {
                title: addressAliasTitle ?? pluginAlias.titleKey,
                key: "addressAlias",
                width: 140,
                className: "register-table__cell--label register-table__cell--mono",
                ellipsis: true,
                render: (_, row) => {
                  if (isVirtualRow(row)) return null;
                  const formatted =
                    row.registerCount === 1 && row.addressValue !== null
                      ? addressAliasHandlers.format(row.addressValue.value, {
                          bits: addressLayout?.bits ?? 16,
                        })
                      : null;
                  return (
                    <DeferredCellLabel
                      row={row}
                      column="addressAlias"
                      radix={registerRadix}
                      tableType={tableTypeTitle}
                      columnLabel={addressAliasTitle ?? pluginAlias.titleKey}
                    >
                      {(ariaLabel) => (
                        <AddressAliasCell
                          rowId={row.rowId}
                          aliasId={pluginAlias.id}
                          value={formatted?.ok ? formatted.value : ""}
                          disabled={row.registerCount !== 1}
                          ariaLabel={ariaLabel}
                        />
                      )}
                    </DeferredCellLabel>
                  );
                },
              } satisfies ColumnType<RegisterRow>,
            ]
          : []),
      ] as ColumnType<RegisterRow>[],
    [
      t,
      addressLayout,
      registerRadix,
      maxOrder,
      sheetWritable,
      tableTypeTitle,
      pluginAlias,
      addressAliasHandlers,
      addressAliasTitle,
    ],
  );
  return { identityColumns };
}
