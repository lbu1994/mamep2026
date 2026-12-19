import { useMemo } from "react";
import { DownOutlined } from "@ant-design/icons";
import type { ColumnType } from "antd/es/table";
import type { RegisterRow } from "@mamep2026/domain";
import { rowDataTypeError } from "@mamep2026/register-table";
import { isVirtualBitRow, isVirtualChildRow, isVirtualRow } from "../rows/tree-rows";
import { TruncatedText } from "../../../shared/components/TruncatedText";
import { RegisterCell } from "../cells/AddressCell";
import { DeferredCellLabel } from "../cells/DeferredCellLabel";
import { WpCell } from "../cells/PollingCell";
import { ReadCell } from "../cells/ReadCell";
import { ChildAddressCell } from "../cells/ChildCells";
import { BitRegisterCell } from "../cells/BitCells";
import type { useTableContributions } from "../hooks/useTableContributions";
import type { useTableSearch } from "../hooks/useTableSearch";
import type { useTableSettings } from "../hooks/useTableSettings";

export function useAddressColumns(
  tableSettingsModel: ReturnType<typeof useTableSettings>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { addressMainLabel, addressRadixLabel, registerRadix, addressColumnLabel } =
    tableSettingsModel;
  const { tableTypeTitle, t, sheetType, dataTypeResolver, communicationReasonId } =
    tableContributionsModel;
  const { cellValidationErrors, addressLayout } = tableSearchModel;
  const addressColumns = useMemo<ColumnType<RegisterRow>[]>(
    () =>
      [
        {
          title: (
            <TruncatedText
              className="register-table__column-title"
              text={`${addressMainLabel}[${addressRadixLabel}]`}
            >
              {addressMainLabel}
              <small className="register-table__radix-note">[{addressRadixLabel}]</small>
              <DownOutlined className="register-table__address-sort" aria-hidden />
            </TruncatedText>
          ),
          key: "address",
          // 默认宽 144：等宽字体下表头 "Address[DEC]" 单行完整显示，且与 Name(150) 视觉协调。
          // 拖拽仍可自由调整（minWidth 80），此值仅默认宽度。
          width: 144,
          align: "left",
          className: "register-table__cell--label register-table__cell--mono",
          // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
          ellipsis: true,
          render: (_, row) => {
            if (isVirtualBitRow(row)) {
              return <BitRegisterCell row={row} radix={registerRadix} />;
            }
            if (isVirtualChildRow(row)) {
              return <ChildAddressCell row={row} radix={registerRadix} />;
            }
            return (
              <DeferredCellLabel
                row={row}
                column="address"
                radix={registerRadix}
                tableType={tableTypeTitle}
                columnLabel={addressColumnLabel}
              >
                {(ariaLabel) => (
                  <RegisterCell
                    rowId={row.rowId}
                    addressDraft={row.addressDraft}
                    ariaLabel={ariaLabel}
                    {...(cellValidationErrors[`${row.rowId}:address`] !== undefined
                      ? { error: cellValidationErrors[`${row.rowId}:address`] }
                      : {})}
                  />
                )}
              </DeferredCellLabel>
            );
          },
        },
        {
          title: t("table.wp"),
          key: "wp",
          width: 56,
          align: "center",
          render: (_, row) =>
            isVirtualRow(row) ? null : (
              <WpCell
                rowId={row.rowId}
                rowNumber={row.order}
                addressDraft={row.addressDraft}
                pollingEnabled={row.pollingEnabled}
                hasAddress={
                  row.addressValue !== null &&
                  (!addressLayout?.scalarTypes ||
                    !rowDataTypeError(sheetType, row, dataTypeResolver, addressLayout))
                }
                communicationReasonId={communicationReasonId}
              />
            ),
        },
        {
          title: t("table.read"),
          key: "read",
          width: 64,
          align: "center",
          render: (_, row) =>
            isVirtualRow(row) ? null : (
              <ReadCell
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
        },
      ] as ColumnType<RegisterRow>[],
    [
      t,
      addressLayout,
      registerRadix,
      cellValidationErrors,
      sheetType,
      dataTypeResolver,
      tableTypeTitle,
      communicationReasonId,
      addressColumnLabel,
      addressMainLabel,
      addressRadixLabel,
    ],
  );
  return { addressColumns };
}
