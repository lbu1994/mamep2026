import { memo } from "react";
import Switch from "antd/es/switch";
import type { RegisterRadix } from "@mamep2026/domain";
import { formatRegisterAddress } from "@mamep2026/data-conversion";
import { type VirtualBitRow } from "../rows/tree-rows";
import { useAppStore } from "../../../state/app-store";
import { useTableTranslation } from "../shared/table-context";
import { EditableCellValue } from "../editing/EditableCellValue";

// ---- 位明细虚拟行----
// 位行 = 一个 16 位寄存器展开出的 16 行之一（bit15 → bit0）：Name 列位名称（可编辑，同 Comment 列），
// Address 列显示「寄存器地址 + Bit 序号」（掩码作为 hover 提示），Data 列**只有开关 1/0**
// （未读取时以破折号区分零值；只改当前值、**不写设备**），Comment 列可编辑位注释（入撤销栈）。
// 其余列（No/WP/Read/Write/Type/Scale/拖拽/多选/右键菜单）维持不可用；
// 只读表（discrete-input/input-register）可展开查看但开关与 Name/注释编辑禁用。

/** 位行 Name 列：位名称（可编辑，语义同 Comment 列；只读表禁用）。 */
export const BitNameCell = memo(function BitNameCell({
  row,
  writable,
  ariaLabel,
}: {
  row: VirtualBitRow;
  /** 本表可写（只读表禁用编辑）。 */
  writable: boolean;
  ariaLabel: string;
}) {
  const setBitName = useAppStore((s) => s.setBitName);
  return (
    <EditableCellValue
      value={row.name}
      columnKey="name"
      ariaLabel={ariaLabel}
      disabled={!writable}
      onCommit={(value) =>
        setBitName(
          row.__virtualBit.parentRowId,
          row.__virtualBit.registerIndex,
          row.__virtualBit.bit,
          value,
        )
      }
    />
  );
});

/**
 * 位行 Address 列：寄存器地址 + Bit 序号（如 `2000 Bit 15`，只读）；
 * 位掩码（如 `0x8000`）作为 hover 提示保留。
 */
export const BitRegisterCell = memo(function BitRegisterCell({
  row,
  radix,
}: {
  row: VirtualBitRow;
  radix: RegisterRadix;
}) {
  const { t } = useTableTranslation();
  return (
    <span className="register-table__derived-address" title={row.__virtualBit.maskText}>
      {`${formatRegisterAddress(row.__virtualBit.address, radix, row.__virtualBit.addressLayout)} ${t(
        "table.bitLabel",
        { bit: row.__virtualBit.bit },
      )}`}
    </span>
  );
});

/**
 * 位行 Data 列：开关旁显示当前位值，未读取时显示破折号；开关仍可切换
 * （按「cellText 派生、失败即全 0」基准）。
 * 只改当前值、**不写设备**、不入撤销栈；只读表的开关禁用。
 */
export const BitDataCell = memo(function BitDataCell({
  row,
  writable,
  ariaLabel,
}: {
  row: VirtualBitRow;
  /** 本表可写（只读表禁用切换）。 */
  writable: boolean;
  ariaLabel: string;
}) {
  const setRegisterBitValue = useAppStore((s) => s.setRegisterBitValue);
  const value = row.__virtualBit.value;
  return (
    <div className="register-table__bit-value">
      <Switch
        className="register-table__bit-toggle"
        disabled={!writable}
        checked={value === 1}
        data-register-cell="data"
        aria-label={ariaLabel}
        onChange={(checked) => {
          if (!writable) return;
          setRegisterBitValue(
            // 必须用**真实**父行 rowId（范围行的寄存器子行 id 是派生的虚拟 id，store 中不存在）。
            row.__virtualBit.parentRowId,
            row.__virtualBit.registerIndex,
            row.__virtualBit.bit,
            checked ? 1 : 0,
          );
        }}
      />
      <span className="register-table__bit-reading">{value ?? "—"}</span>
    </div>
  );
});

/** 位行 Comment 列：可编辑位注释（入撤销栈；只读表禁用）。 */
export const BitCommentCell = memo(function BitCommentCell({
  row,
  writable,
  ariaLabel,
}: {
  row: VirtualBitRow;
  /** 本表可写（只读表禁用编辑）。 */
  writable: boolean;
  ariaLabel: string;
}) {
  const setBitComment = useAppStore((s) => s.setBitComment);
  return (
    <EditableCellValue
      value={row.comment}
      columnKey="comment"
      ariaLabel={ariaLabel}
      disabled={!writable}
      onCommit={(value) =>
        setBitComment(
          row.__virtualBit.parentRowId,
          row.__virtualBit.registerIndex,
          row.__virtualBit.bit,
          value,
        )
      }
    />
  );
});
