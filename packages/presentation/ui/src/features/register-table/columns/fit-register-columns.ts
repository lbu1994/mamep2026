import { formatRegisterAddress } from "@mamep2026/data-conversion";
import type { DataType, RegisterRadix, RegisterRow } from "@mamep2026/domain";
import type { TFunction } from "i18next";
import { isVirtualBitRow, isVirtualChildRow } from "../rows/tree-rows";
import { clampColumnWidth } from "./column-resize";

type FitRow = RegisterRow & { children?: FitRow[] };

interface FitOptions {
  columns: { key: string; title: string }[];
  rows: readonly FitRow[];
  expanded: ReadonlySet<React.Key>;
  root: HTMLElement;
  radix: RegisterRadix;
  t: TFunction;
  typeCaption(type: DataType): string;
  /** 插件表地址别名列（如参数号）的显示文本；未提供时不测量该列。 */
  addressAliasText?(row: RegisterRow): string;
}

/** Measure the data behind the visible view, including rows outside the virtual window. */
export function fitRegisterColumns({
  columns,
  rows,
  expanded,
  root,
  radix,
  t,
  typeCaption,
  addressAliasText,
}: FitOptions) {
  const canvas = root.ownerDocument.createElement("canvas").getContext("2d");
  const widths: Record<string, number> = {};
  const insets = new Map<string, number>();
  const fonts = new Map<string, string>();
  function fontFor(element: Element) {
    const style = getComputedStyle(element);
    return `${style.fontWeight || "normal"} ${style.fontSize || "14px"} ${style.fontFamily || "sans-serif"}`;
  }
  function measure(text: string, font: string) {
    if (!canvas) return Array.from(text).length * 14;
    canvas.font = font;
    return Math.ceil(canvas.measureText(text).width);
  }
  for (const { key, title } of columns) {
    const cell = root.querySelector(
      `.ant-table-row [data-column-key="${key}"]`,
    );
    const text = cell?.querySelector(
      ".register-table__editable-cell-value-wrap__text",
    );
    fonts.set(
      key,
      fontFor(
        text ?? cell?.querySelector("[data-register-cell]") ?? cell ?? root,
      ),
    );
    if (key === "type" && cell) {
      const caption = cell.querySelector(
        ".register-type-trigger > span:first-child, .ant-select-content, .register-table__virtual-placeholder-select-value",
      );
      if (caption) fonts.set(key, fontFor(caption));
      const picker = cell.querySelector(
        ".register-type-trigger, .register-type-select, .register-table__virtual-placeholder--select",
      );
      if (picker) {
        const style = getComputedStyle(picker);
        const cellStyle = getComputedStyle(cell);
        const arrow = picker.querySelector(
          ".anticon, .ant-select-suffix, .register-table__virtual-placeholder-select-arrow",
        );
        const padding = [cellStyle, style].reduce(
          (sum, box) =>
            sum +
            (parseFloat(box.paddingInlineStart) || 0) +
            (parseFloat(box.paddingInlineEnd) || 0) +
            (parseFloat(box.borderInlineStartWidth) || 0) +
            (parseFloat(box.borderInlineEndWidth) || 0),
          0,
        );
        insets.set(
          key,
          Math.ceil(
            padding +
              (arrow?.getBoundingClientRect().width ?? 14) +
              (parseFloat(style.columnGap) || 4) +
              2,
          ),
        );
      }
    }
    if (cell && text) {
      insets.set(
        key,
        Math.ceil(
          cell.getBoundingClientRect().width -
            text.getBoundingClientRect().width,
        ),
      );
    }
    const header =
      root.querySelector(`th[data-column-key="${key}"]`) ??
      root.querySelector("th") ??
      root;
    const style = getComputedStyle(header);
    const headerPadding =
      (parseFloat(style.paddingInlineStart) || 0) +
      (parseFloat(style.paddingInlineEnd) || 0) +
      (parseFloat(style.borderInlineEndWidth) || 0);
    const label = header.querySelector(".register-table__column-title");
    let headerTextWidth = measure(title, fontFor(header));
    if (label) {
      const range = root.ownerDocument.createRange();
      range.selectNodeContents(label);
      // Include nested radix text, its margin, and the fonts actually used by the header.
      if (typeof range.getBoundingClientRect === "function") {
        headerTextWidth = Math.max(
          headerTextWidth,
          range.getBoundingClientRect().width,
        );
      }
    }
    widths[key] = clampColumnWidth(
      key,
      Math.ceil(headerTextWidth + headerPadding + 2),
    );
    const control = cell?.querySelector(
      ".register-table__row-action, [role='switch']",
    );
    if (cell && control) {
      const style = getComputedStyle(cell);
      const padding =
        parseFloat(style.paddingInlineStart) +
        parseFloat(style.paddingInlineEnd);
      widths[key] = Math.max(
        widths[key],
        Math.ceil(control.getBoundingClientRect().width + (padding || 0) + 1),
      );
    }
  }
  function include(key: string, text: string, chrome: number) {
    const font = fonts.get(key);
    if (font)
      widths[key] = Math.max(
        widths[key] ?? 0,
        measure(text, font) + Math.max(chrome, insets.get(key) ?? 0),
      );
  }
  function visit(row: FitRow) {
    const bit = isVirtualBitRow(row) ? row.__virtualBit : null;
    const child = isVirtualChildRow(row) ? row.__virtualChild : null;
    const address = bit
      ? `${formatRegisterAddress(bit.address, radix, bit.addressLayout)} ${t("table.bitLabel", { bit: bit.bit })}`
      : child
        ? formatRegisterAddress(child.address, radix, child.addressLayout)
        : row.addressDraft;
    if (!bit && !child) include("no", String(row.order), 34);
    include("address", address, 22);
    include("name", row.name, 22);
    if (addressAliasText) include("addressAlias", addressAliasText(row), 22);
    include("comment", row.comment, 22);
    // 暂无已挂载单元格时也为两侧留白、结果图标和间隔预留空间。
    include("data", row.cellText, 46);
    if (!bit) include("type", typeCaption(row.dataType), 56);
    if (expanded.has(row.rowId)) row.children?.forEach(visit);
  }
  rows.forEach(visit);
  for (const key of ["wp", "read", "write"]) {
    if (fonts.has(key)) widths[key] = Math.max(widths[key] ?? 0, 48);
  }
  return widths;
}
