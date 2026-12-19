import type { TFunction } from "i18next";
import type { RegisterRadix, RegisterRow } from "@mamep2026/domain";
import { formatRegisterAddress } from "@mamep2026/data-conversion";
import { isVirtualBitRow, isVirtualChildRow } from "../rows/tree-rows";

/**
 * 逐行重复控件的可访问名称：动作 + 行号 + 当前地址。
 * 行号随重排更新；地址取可见 draft 文本，兼容范围写法并在地址提交后同步更新。
 */
export function rowControlAriaLabel(
  t: TFunction,
  action: string,
  rowNumber: number,
  addressText: string,
): string {
  const address = addressText.trim();
  return address === ""
    ? t("table.rowControlLabelNoAddress", { action, row: rowNumber })
    : t("table.rowControlLabel", { action, row: rowNumber, address });
}

export type EditableCellColumnKey = "name" | "address" | "addressAlias" | "data" | "comment";

/** 可编辑单元格名称：表头 + 行号 + 当前地址 + 本地化表类型。 */
export function editableCellAriaLabel(
  t: TFunction,
  column: string,
  rowNumber: number,
  addressText: string,
  tableType: string,
): string {
  const address = addressText.trim();
  return address === ""
    ? t("table.editableCellLabelNoAddress", {
        column,
        row: rowNumber,
        tableType,
      })
    : t("table.editableCellLabel", {
        column,
        row: rowNumber,
        address,
        tableType,
      });
}

export function editableCellRowContext(
  row: RegisterRow,
  radix: RegisterRadix,
  t: TFunction,
): { rowNumber: number; addressText: string } {
  if (isVirtualBitRow(row)) {
    const address =
      row.addressValue === null
        ? ""
        : formatRegisterAddress(row.__virtualBit.address, radix, row.__virtualBit.addressLayout);
    return {
      rowNumber: row.__virtualBit.parentOrder,
      addressText:
        address === "" ? "" : `${address} ${t("table.bitLabel", { bit: row.__virtualBit.bit })}`,
    };
  }
  if (isVirtualChildRow(row)) {
    return {
      rowNumber: row.__virtualChild.parentOrder,
      addressText:
        row.addressValue === null
          ? ""
          : formatRegisterAddress(
              row.__virtualChild.address,
              radix,
              row.__virtualChild.addressLayout,
            ),
    };
  }
  return { rowNumber: row.order, addressText: row.addressDraft };
}
