import { formatRegisterAddress } from "@mamep2026/data-conversion";
import type { RowId } from "@mamep2026/domain";
import { isVirtualBitRow, isVirtualChildRow, type TreeRow } from "../rows/tree-rows";

type SearchRow = TreeRow & { children?: SearchRow[] };

/** 子行命中时保留父级路径，展开后仍按原行 ID 编辑。 */
export function searchRegisterRows(
  rows: SearchRow[],
  query: string,
  aliasText?: (row: TreeRow) => string | undefined,
) {
  const expandedKeys: RowId[] = [];
  const hexValue = /^0x[\da-f]+$/.test(query) ? Number(query) : null;

  function matches(row: SearchRow): boolean {
    if (row.name.toLowerCase().includes(query)) return true;
    const detail = isVirtualChildRow(row)
      ? row.__virtualChild
      : isVirtualBitRow(row)
        ? row.__virtualBit
        : undefined;
    if (!detail && row.addressDraft.toLowerCase().includes(query)) return true;
    if (!detail) {
      const alias = aliasText?.(row);
      if (alias && alias.toLowerCase().includes(query)) return true;
    }
    if (!row.addressValue) return false;
    const address = detail?.address ?? row.addressValue.value;
    const hex = formatRegisterAddress(address, "hex", detail?.addressLayout).toLowerCase();
    return (
      address === hexValue ||
      String(address).includes(query) ||
      `0x${hex}`.includes(query)
    );
  }

  function filter(source: SearchRow[]): SearchRow[] {
    const result: SearchRow[] = [];
    for (const row of source) {
      if (matches(row)) {
        result.push(row);
      } else if (row.children) {
        const children = filter(row.children);
        if (children.length > 0) {
          expandedKeys.push(row.rowId);
          result.push({ ...row, children });
        }
      }
    }
    return result;
  }

  return { rows: filter(rows), expandedKeys };
}
