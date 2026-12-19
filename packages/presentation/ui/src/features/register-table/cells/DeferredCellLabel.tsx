import type { RegisterRadix, RegisterRow } from "@mamep2026/domain";
import { isVirtualRow } from "../rows/tree-rows";
import { useTableTranslation } from "../shared/table-context";
import { useDeferredCellPlaceholder } from "../shared/deferred-render";
import {
  type EditableCellColumnKey,
  editableCellAriaLabel,
  editableCellRowContext,
} from "./cell-labels";

/** Format accessible names when interactive cells replace hidden placeholders. */
export function DeferredCellLabel({
  row,
  column,
  radix,
  tableType,
  columnLabel,
  children,
}: {
  row: RegisterRow;
  column: EditableCellColumnKey;
  radix: RegisterRadix;
  tableType: string;
  /** 覆盖列名（插件表用插件翻译，不回退到宿主固定槽位）。 */
  columnLabel?: string;
  children: (label: string) => React.ReactNode;
}): React.ReactNode {
  const { t } = useTableTranslation();
  const placeholder = useDeferredCellPlaceholder();
  if (placeholder && !isVirtualRow(row)) return children("");
  const { rowNumber, addressText } = editableCellRowContext(row, radix, t);
  const resolvedColumnLabel =
    columnLabel ??
    (column === "address"
      ? t(radix === "hex" ? "table.addressHex" : "table.addressDec")
      : t(`table.${column}`));
  return children(editableCellAriaLabel(t, resolvedColumnLabel, rowNumber, addressText, tableType));
}
