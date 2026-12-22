import { useDevices } from "../../devices/state";
import { bitInfo } from "@mamep2026/register-table";
import { useMemo } from "react";
import type { ColumnType } from "antd/es/table";
import type { RegisterRow } from "@mamep2026/domain";
import { isVirtualBitRow, isVirtualChildRow } from "../rows/tree-rows";
import { DeferredCellLabel } from "../cells/DeferredCellLabel";
import { CommentCell } from "../cells/CommentCell";
import { ChildCommentCell } from "../cells/ChildCells";
import { BitCommentCell } from "../cells/BitCells";
import type { useTableContributions } from "../hooks/useTableContributions";
import type { useTableSettings } from "../hooks/useTableSettings";

export function useCommentColumns(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSettingsModel: ReturnType<typeof useTableSettings>,
) {
  const { t, tableTypeTitle, sheetWritable } = tableContributionsModel;
  const index = useDevices((s) =>
    s.indexes.get(tableContributionsModel.sheetId),
  );
  const { registerRadix } = tableSettingsModel;
  const commentColumns = useMemo<ColumnType<RegisterRow>[]>(
    () =>
      [
        {
          title: t("table.comment"),
          key: "comment",
          className: "register-table__cell--label",
          // 单行不换行 + 超长省略 + hover title（框架列级 ellipsis，表头/正文统一生效）。
          ellipsis: true,
          render: (_, row) => {
            const description =
              index &&
              (isVirtualBitRow(row)
                ? bitInfo(
                    index,
                    row.definition,
                    row.definition?.offset ?? row.__virtualBit.registerIndex,
                    row.__virtualBit.bit,
                  )?.description
                : index.byId.get(row.definition?.id ?? "")?.description);
            return (
              <DeferredCellLabel
                row={row}
                column="comment"
                radix={registerRadix}
                tableType={tableTypeTitle}
              >
                {(ariaLabel) => (
                  <>
                    {isVirtualBitRow(row) ? (
                      <BitCommentCell
                        row={row}
                        writable={sheetWritable}
                        ariaLabel={ariaLabel}
                      />
                    ) : isVirtualChildRow(row) ? (
                      <ChildCommentCell row={row} ariaLabel={ariaLabel} />
                    ) : (
                      <CommentCell
                        rowId={row.rowId}
                        comment={row.comment}
                        ariaLabel={ariaLabel}
                      />
                    )}
                    {description && (
                      <small
                        tabIndex={0}
                        title={description}
                        style={{ opacity: 0.72 }}
                      >
                         {description}
                      </small>
                    )}
                  </>
                )}
              </DeferredCellLabel>
            );
          },
        },
      ] as ColumnType<RegisterRow>[],
    [index, t, registerRadix, sheetWritable, tableTypeTitle],
  );
  return { commentColumns };
}
