import { memo } from "react";
import Typography from "antd/es/typography";
import type { RegisterRadix, SheetType } from "@mamep2026/domain";
import { coreTableTypeMeta } from "@mamep2026/domain";
import { formatRegisterAddress } from "@mamep2026/data-conversion";
import { dataTypeLabelKey, RADIX_LABEL_KEYS, RADIX_OPTIONS } from "../editing/type-split";
import { type VirtualChildRow } from "../rows/tree-rows";
import { useAppStore } from "../../../state/app-store";
import { RegisterTypePicker } from "../components/RegisterTypePicker";
import { useTableTranslation } from "../shared/table-context";
import { EditableCellValue } from "../editing/EditableCellValue";

// ---- 范围行虚拟子行（+ 子行可编辑化）----
// Each child represents one register. Address shows its read-only address.
// Name, Data, Type (including Scale), and Comment edits update the parent through
// commitChildCellText / setChildMeta. Children do not expose device or row actions.

/** 子行 Address 列：实际地址（按表进制格式化），只读。 */
export const ChildAddressCell = memo(function ChildAddressCell({
  row,
  radix,
}: {
  row: VirtualChildRow;
  radix: RegisterRadix;
}) {
  return (
    <span className="register-table__derived-address">
      {formatRegisterAddress(row.__virtualChild.address, radix, row.__virtualChild.addressLayout)}
    </span>
  );
});

/** 子行 Name 列：可编辑（写回父行 registers[i].name）。 */
export const ChildNameCell = memo(function ChildNameCell({
  row,
  ariaLabel,
}: {
  row: VirtualChildRow;
  ariaLabel: string;
}) {
  const setChildMeta = useAppStore((s) => s.setChildMeta);
  return (
    <EditableCellValue
      value={row.name}
      columnKey="name"
      ariaLabel={ariaLabel}
      onCommit={(value) =>
        setChildMeta(row.__virtualChild.parentRowId, row.__virtualChild.index, {
          name: value,
        })
      }
    />
  );
});

/** 子行 Data 列：可编辑（按子行自身 Type 解析，回写父行 registerValues[i] 并同步组合文本）。 */
export const ChildDataCell = memo(function ChildDataCell({
  row,
  ariaLabel,
}: {
  row: VirtualChildRow;
  ariaLabel: string;
}) {
  const commitChildCellText = useAppStore((s) => s.commitChildCellText);
  return (
    <EditableCellValue
      value={row.cellText}
      readRowId={row.__virtualChild.parentRowId}
      columnKey="data"
      ariaLabel={ariaLabel}
      onCommit={(value) =>
        commitChildCellText(row.__virtualChild.parentRowId, row.__virtualChild.index, value)
      }
    />
  );
});

/** 子行 Type 列：可下拉选择（写回父行 registers[i].dataType，仅影响该子行展示与编辑解析）。 */
export const ChildTypeCell = memo(function ChildTypeCell({
  row,
  sheetType,
}: {
  row: VirtualChildRow;
  sheetType: SheetType;
}) {
  const { t } = useTableTranslation();
  const setChildMeta = useAppStore((s) => s.setChildMeta);
  if (coreTableTypeMeta(sheetType)?.bitValue) {
    const key = dataTypeLabelKey(row.dataType);
    return <Typography.Text type="danger">{key === null ? row.dataType : t(key)}</Typography.Text>;
  }
  return (
    <RegisterTypePicker
      dataType={row.dataType}
      label={t("table.type")}
      scaleLabel={t("table.scale")}
      onChange={(nextType) => {
        setChildMeta(row.__virtualChild.parentRowId, row.__virtualChild.index, {
          dataType: nextType,
        });
      }}
      options={RADIX_OPTIONS.filter(
        (r) => r !== "float" && r !== "unix-timestamp" && r !== "bool",
      ).map((r) => ({
        value: r,
        label: t(RADIX_LABEL_KEYS[r]),
        title: "",
      }))}
    />
  );
});

/** 子行 Comment 列：可编辑（写回父行 registers[i].comment）。 */
export const ChildCommentCell = memo(function ChildCommentCell({
  row,
  ariaLabel,
}: {
  row: VirtualChildRow;
  ariaLabel: string;
}) {
  const setChildMeta = useAppStore((s) => s.setChildMeta);
  return (
    <EditableCellValue
      value={row.comment}
      columnKey="comment"
      ariaLabel={ariaLabel}
      onCommit={(value) =>
        setChildMeta(row.__virtualChild.parentRowId, row.__virtualChild.index, {
          comment: value,
        })
      }
    />
  );
});
