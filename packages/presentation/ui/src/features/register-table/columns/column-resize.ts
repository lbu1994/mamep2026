/**
 * 寄存器表列宽拖拽辅助。
 * 纯常量/纯函数，不依赖 React/antd，便于在 jsdom 中单测（jsdom 无法模拟真实拖拽）。
 */

/**
 * Minimum column widths in pixels.
 * Read and write reserve 56px for the action and 4px on each side.
 * Type uses 160 to fit the Type and Scale controls in one cell.
 * Actions uses 96 to keep its buttons on one line.
 */
export const COLUMN_MIN_WIDTHS: Record<string, number> = {
  no: 40,
  name: 80,
  addressAlias: 80,
  address: 80,
  wp: 40,
  read: 64,
  write: 64,
  data: 80,
  type: 160,
  comment: 80,
  actions: 96,
};

/** 未收录列的兜底最小宽度（px）。 */
const FALLBACK_MIN_WIDTH = 40;

/**
 * 拖拽列宽下限钳制：低于该列 minWidth 时钳到 minWidth，防止列被拖得过窄。
 * @param columnKey 列 key（未收录列使用兜底值）。
 * @param width 拖拽得到的宽度（px）。
 * @param minWidths 各列最小宽度表（默认全表配置，便于单测注入）。
 */
export function clampColumnWidth(
  columnKey: string,
  width: number,
  minWidths: Readonly<Record<string, number>> = COLUMN_MIN_WIDTHS,
): number {
  const min = minWidths[columnKey] ?? FALLBACK_MIN_WIDTH;
  return Math.max(min, width);
}
