import { useMemo } from "react";
import type { ColumnType } from "antd/es/table";
import type { RegisterRow } from "@mamep2026/domain";
import { coreTableTypeMeta } from "@mamep2026/domain";
import { rowDataTypeError } from "@mamep2026/register-table";
import { isVirtualBitRow, isVirtualChildRow, isVirtualRow } from "../rows/tree-rows";
import { DeferredCellLabel } from "../cells/DeferredCellLabel";
import { DataCell } from "../cells/DataCell";
import { WriteCell } from "../cells/WriteCell";
import { TypeCell } from "../cells/TypeCell";
import { ChildDataCell, ChildTypeCell } from "../cells/ChildCells";
import { BitDataCell } from "../cells/BitCells";
import type { useTableContributions } from "../hooks/useTableContributions";
import type { useTableSearch } from "../hooks/useTableSearch";
import type { useTableSettings } from "../hooks/useTableSettings";

export function useDataColumns(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSettingsModel: ReturnType<typeof useTableSettings>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const {
    t,
    tableTypeTitle,
    sheetWritable,
    sheetType,
    sheetId,
    dataTypeResolver,
    communicationReasonId,
  } = tableContributionsModel;
  const { registerRadix } = tableSettingsModel;
  const simulation = sheetType === "holding-register" ? tableContributionsModel.host?.simulation : undefined;
  const { cellValidationErrors, addressLayout } = tableSearchModel;
  const dataColumns = useMemo<ColumnType<RegisterRow>[]>(
    () =>
      [
        {
          title: t("table.data"),
          key: "data",
          // 容纳大号等宽字体的双字读数（FFFF FFFF）及右侧结果图标。
          width: 140,
          align: "right",
          className: "register-table__cell--reading register-table__cell--mono",
          // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
          ellipsis: true,
          render: (_, row) => {
            return (
              <DeferredCellLabel
                row={row}
                column="data"
                radix={registerRadix}
                tableType={tableTypeTitle}
              >
                {(ariaLabel) =>
                  isVirtualBitRow(row) ? (
                    <BitDataCell row={row} writable={sheetWritable} ariaLabel={ariaLabel} />
                  ) : isVirtualChildRow(row) ? (
                    <ChildDataCell row={row} ariaLabel={ariaLabel} />
                  ) : (
                    <DataCell
                      sheetType={sheetType}
                      dataType={row.dataType}
                      registerCount={row.registerCount}
                      rowId={row.rowId}
                      cellText={row.cellText}
                      ariaLabel={ariaLabel}
                      {...(cellValidationErrors[`${row.rowId}:data`] !== undefined
                        ? { error: cellValidationErrors[`${row.rowId}:data`] }
                        : {})}
                    />
                  )
                }
              </DeferredCellLabel>
            );
          },
        },
        ...(sheetWritable
          ? [
              {
                title: t("table.write"),
                key: "write",
                width: 64,
                align: "center",
                render: (_, row) =>
                  isVirtualRow(row) ? null : (
                    <WriteCell
                      sheetId={sheetId}
                      simulation={simulation}
                      address={row.addressValue?.value}
                      registerCount={row.registerCount}
                      rowId={row.rowId}
                      rowNumber={row.order}
                      addressDraft={row.addressDraft}
                      hasAddress={row.addressValue !== null}
                      typeCountValid={
                        rowDataTypeError(sheetType, row, dataTypeResolver, addressLayout) === null
                      }
                      communicationReasonId={communicationReasonId}
                    />
                  ),
              } satisfies ColumnType<RegisterRow>,
            ]
          : []),
        ...(coreTableTypeMeta(sheetType)?.bitValue
          ? []
          : [
              {
                title: t("table.type"),
                key: "type",
                width: 180,
                align: "center",
                className: "register-table__cell--center",
                render: (_, row) => {
                  if (isVirtualBitRow(row)) return null;
                  return (
                    <div className="register-table__type-controls">
                      <div className="register-table__type-control">
                        {isVirtualChildRow(row) ? (
                          <ChildTypeCell row={row} sheetType={sheetType} />
                        ) : (
                          <TypeCell
                            layout={addressLayout}
                            addressDraft={row.addressDraft}
                            addressValue={row.addressValue}
                            registers={row.registers}
                            sheetType={sheetType}
                            rowId={row.rowId}
                            dataType={row.dataType}
                            registerCount={row.registerCount}
                          />
                        )}
                      </div>
                    </div>
                  );
                },
              } satisfies ColumnType<RegisterRow>,
            ]),
      ] as ColumnType<RegisterRow>[],
    [
      t,
      addressLayout,
      registerRadix,
      cellValidationErrors,
      simulation,
      sheetId,
      sheetWritable,
      sheetType,
      dataTypeResolver,
      tableTypeTitle,
      communicationReasonId,
    ],
  );
  return { dataColumns };
}
