import type { DeviceIndex } from "../devices/index-map";
import { sameDevice } from "@mamep2026/domain";
import { detachRow } from "../devices/binding";
import { rowDataTypeError } from "../validation/type-validation";
/**
 * 行剪贴板模型（纯函数）。
 * - 复制/剪切只携带可粘贴字段，运行时状态（轮询/追踪/结果值）一律清零；
 * - 地址以内部十进制数值传递，粘贴时按目标表进制重新格式化（与提交路径同源规范化），
 *   避免跨表进制歧义；
 * - 系统剪贴板 CSV：表头 Name,Address,Data,Type,Comment，Address 为十进制数值；
 *   多寄存器范围行编码为 "start-end"（十进制），解码时恢复 registerCount；
 * - Data 文本粘贴时按行自身 Type 规范化：解析成功写回规范显示文本，失败保留原文；
 * - 非法数据不得静默丢弃：粘贴返回结构化 issue 汇总（docs/AGENTS.md §32-26）。
 */
import {
  createEmptyRow,
  dataTypes,
  RegisterAddress,
  registerRangeFits,
  DEFAULT_ADDRESS_LAYOUT,
  MAX_ROW_REGISTER_COUNT,
  type DataType,
  type RegisterRadix,
  type RegisterRow,
  type RegisterSheet,
} from "@mamep2026/domain";
import {
  formatRegisterAddressRange,
  parseRegisterAddressDraft,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";
import { commitAddress } from "../validation/address";
import { canonicalCellText } from "../validation/cell-text";
import { resizeRegisters } from "../rows/child-register";
import { renumberRows } from "./row-operations";

/** 可粘贴的行字段；地址为内部数值（未提交地址为 null）。 */
export interface RowClipboardData {
  linked?: Pick<
    RegisterRow,
    "definition" | "registers" | "bitNames" | "bitComments" | "registerValues"
  > &
    Pick<RegisterSheet, "device" | "type">;
  name: string;
  addressValue: number | null;
  /** 覆盖的连续寄存器数：范围行 >1，单寄存器行恒为 1。 */
  registerCount: number;
  dataType: DataType;
  cellText: string;
  comment: string;
}

/** 粘贴/解码时收集的行级问题（不静默丢弃，交由 UI 提示）。 */
export type ClipboardIssueCode = "INVALID_ADDRESS" | "UNKNOWN_TYPE";
export interface ClipboardIssue {
  rowIndex: number;
  code: ClipboardIssueCode;
}

const CSV_HEADER = ["Name", "Address", "Data", "Type", "Comment"];

/** 提取可粘贴字段；运行时状态（轮询/追踪/结果值）不入剪贴板。 */
export function toClipboardData(row: RegisterRow): RowClipboardData {
  return {
    name: row.name,
    addressValue: row.addressValue?.value ?? null,
    registerCount: row.registerCount,
    dataType: row.dataType,
    cellText: row.cellText,
    comment: row.comment,
  };
}

/** 按表格顺序提取选中行的剪贴板载荷（不修改原表）。 */
export function copyRowsToClipboard(
  sheet: RegisterSheet,
  rowIds: readonly string[],
): RowClipboardData[] {
  const idSet = new Set(rowIds);
  return sheet.rows
    .filter((row) => idSet.has(row.rowId))
    .map((row) => copyData(row, sheet));
}

/** 剪切：从原表移除选中行并返回载荷。 */
export function cutRowsFromSheet(
  sheet: RegisterSheet,
  rowIds: readonly string[],
): { sheet: RegisterSheet; payload: RowClipboardData[] } {
  const idSet = new Set(rowIds);
  const payload: RowClipboardData[] = [];
  const rows = sheet.rows.filter((row) => {
    if (idSet.has(row.rowId)) {
      payload.push(copyData(row, sheet));
      return false;
    }
    return true;
  });
  return {
    sheet: { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() },
    payload,
  };
}

/**
 * 在目标行之前粘贴载荷行（新 rowId、运行时状态清零、renumber）；
 * 目标行不存在时追加末尾；地址按目标表进制重新格式化；
 * Data 文本按行自身 Type 规范化（解析失败保留原文，不静默丢弃）。
 * resolver 用于插件类型（缺省仅内置）。
 */
export function pasteClipboardRows(
  sheet: RegisterSheet,
  beforeRowId: string | null,
  payload: readonly RowClipboardData[],
  radix: RegisterRadix,
  resolver?: DataTypeResolver,
  target?: DeviceIndex,
): { sheet: RegisterSheet; issues: ClipboardIssue[] } {
  const issues: ClipboardIssue[] = [];
  const newRows = payload.map((data, index) => {
    const row = createEmptyRow(sheet.type, sheet.addressLayout, (type) => resolver?.unitCount(type) ?? 1);
    row.name = data.name;
    row.comment = data.comment;
    row.dataType = data.dataType;
    // 多寄存器范围行：恢复覆盖寄存器数（运行时 registerValues 清零）。
    row.registerCount = data.registerCount;
    // 子行元数据初始化：按父行 dataType 生成默认数组（剪贴板不携带子行元数据）。
    row.registers = resizeRegisters(row, data.registerCount);
    if (data.linked) {
      const {
        definition,
        registers,
        bitNames,
        bitComments,
        registerValues,
        type,
        device,
      } = data.linked;
      const copy = {
        ...row,
        definition,
        registers,
        bitNames,
        bitComments,
        registerValues,
      };
      Object.assign(
        row,
        sameDevice(device, sheet.device) &&
          device?.version === sheet.device?.version &&
          (type === sheet.type ||
            (!!definition?.id && target?.byId.has(definition.id)))
          ? copy
          : detachRow(copy),
      );
    }
    if (sheet.addressLayout?.scalarTypes) {
      const draft = data.addressValue === null ? "" : formatRegisterAddressRange(data.addressValue, 1, "hex", sheet.addressLayout);
      const committed = commitAddress(row, draft, "hex", sheet.addressLayout, resolver);
      const updated = committed.ok ? committed.value : { ...row, addressDraft: draft };
      if (!committed.ok) issues.push({ rowIndex: index, code: "INVALID_ADDRESS" });
      const canonical = canonicalCellText(updated, data.cellText, resolver, sheet.addressLayout);
      return { ...updated, cellText: canonical.ok ? canonical.value : data.cellText };
    }
    // Data 文本规范化：成功写回规范文本；失败保留原文（错误在写入/编辑时按既有校验提示）。
    const canonical =
      rowDataTypeError(sheet.type, row, resolver) === null
        ? canonicalCellText(row, data.cellText, resolver)
        : null;
    row.cellText = canonical?.ok ? canonical.value : data.cellText;
    if (data.addressValue !== null) {
      const addressResult = RegisterAddress.create(data.addressValue, sheet.addressLayout);
      if (addressResult.ok && registerRangeFits(data.addressValue, data.registerCount, sheet.addressLayout)) {
        row.addressValue = addressResult.value;
        // 地址按目标表进制规范化：范围行 "start-end"，单地址等同。
        row.addressDraft = formatRegisterAddressRange(
          addressResult.value.value,
          data.registerCount,
          radix,
          sheet.addressLayout,
        );
      } else {
        issues.push({ rowIndex: index, code: "INVALID_ADDRESS" });
      }
    }
    return row;
  });
  const index = sheet.rows.findIndex((row) => row.rowId === beforeRowId);
  const rows =
    index === -1
      ? [...sheet.rows, ...newRows]
      : [
          ...sheet.rows.slice(0, index),
          ...newRows,
          ...sheet.rows.slice(index),
        ];
  return {
    sheet: { ...sheet, rows: renumberRows(rows), updatedAt: Date.now() },
    issues,
  };
}

export function csvEscape(field: string): string {
  if (/[",\n\r]/.test(field)) {
    return `"${field.replaceAll('"', '""')}"`;
  }
  return field;
}

/** 把载荷编码为系统剪贴板 CSV 文本（RFC4180 风格转义）。 */
export function encodeClipboardCsv(
  payload: readonly RowClipboardData[],
  layout = DEFAULT_ADDRESS_LAYOUT,
): string {
  const lines = [CSV_HEADER.join(",")];
  for (const row of payload) {
    // Address 字段：范围行（registerCount>1）编码为 "start-end"（十进制）。
    const registerField =
      row.addressValue === null
        ? ""
        : layout.scalarTypes ? formatRegisterAddressRange(row.addressValue, 1, "hex", layout)
        : row.registerCount > 1
          ? `${row.addressValue}-${row.addressValue + (row.registerCount - 1) * layout.stride}`
          : String(row.addressValue);
    lines.push(
      [row.name, registerField, row.cellText, row.dataType, row.comment]
        .map(csvEscape)
        .join(","),
    );
  }
  return lines.join("\n");
}

/** 字符级 CSV 解析：支持引号包裹、双引号转义与字段内换行。 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\r") {
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** 解码系统剪贴板 CSV；非法行保留可恢复字段并返回 issue，不静默丢弃。
 * 插件类型白名单经 knownTypes 传入（缺省仅内置）。 */
export function decodeClipboardCsv(
  text: string,
  knownTypes?: readonly string[],
  layout = DEFAULT_ADDRESS_LAYOUT,
  resolver?: DataTypeResolver,
): {
  rows: RowClipboardData[];
  issues: ClipboardIssue[];
} {
  const rows: RowClipboardData[] = [];
  const issues: ClipboardIssue[] = [];
  const parsed = parseCsv(text);
  let start = 0;
  if (
    parsed.length > 0 &&
    (parsed[0] as string[])[0]?.trim().toLowerCase() === "name"
  ) {
    start = 1; // 跳过表头
  }
  for (let i = start; i < parsed.length; i += 1) {
    const fields = parsed[i] as string[];
    if (fields.every((field) => field.trim() === "")) continue;
    const rowIndex = rows.length;
    const [name = "", register = "", cellText = "", type = "", comment = ""] =
      fields;
    let addressValue: number | null = null;
    let registerCount = 1;
    const registerText = register.trim();
    if (layout.scalarTypes) {
      const parsedAddress = parseRegisterAddressDraft(register, "hex", layout);
      if (parsedAddress.ok) addressValue = parsedAddress.value?.value ?? null;
      else issues.push({ rowIndex, code: "INVALID_ADDRESS" });
    } else if (registerText !== "") {
      // 单值或范围（"start-end"）：均为十进制。
      const rangeMatch = /^(\d+)-(\d+)$/.exec(registerText);
      const single = /^[0-9]+$/.test(registerText);
      if (rangeMatch !== null) {
        const start = Number.parseInt(rangeMatch[1] ?? "", 10);
        const end = Number.parseInt(rangeMatch[2] ?? "", 10);
        if (end >= start) {
          const count = (end - start) / layout.stride + 1;
          const addressResult = RegisterAddress.create(start, layout);
          if (addressResult.ok && count <= MAX_ROW_REGISTER_COUNT && registerRangeFits(start, count, layout)) {
            addressValue = addressResult.value.value;
            registerCount = count;
          } else {
            issues.push({ rowIndex, code: "INVALID_ADDRESS" });
          }
        } else {
          issues.push({ rowIndex, code: "INVALID_ADDRESS" });
        }
      } else if (single) {
        const addressResult = RegisterAddress.create(
          Number.parseInt(registerText, 10),
          layout,
        );
        if (addressResult.ok) {
          addressValue = addressResult.value.value;
        } else {
          issues.push({ rowIndex, code: "INVALID_ADDRESS" });
        }
      } else {
        issues.push({ rowIndex, code: "INVALID_ADDRESS" });
      }
    }
    const typeText = type.trim();
    let dataType: DataType = layout.scalarTypes?.[0]?.type ?? "hex";
    if (
      (dataTypes as readonly string[]).includes(typeText) ||
      layout.scalarTypes?.some((o) => o.type === typeText) ||
      (knownTypes ?? []).includes(typeText)
    ) {
      dataType = typeText as DataType;
    } else if (typeText !== "") {
      if (layout.scalarTypes) dataType = typeText;
      issues.push({ rowIndex, code: "UNKNOWN_TYPE" });
    }
    if (layout.scalarTypes) registerCount = Math.max(1, resolver?.unitCount(dataType) ?? 1);
    rows.push({
      name,
      addressValue,
      registerCount,
      dataType,
      cellText,
      comment,
    });
  }
  return { rows, issues };
}

function copyData(row: RegisterRow, sheet: RegisterSheet): RowClipboardData {
  const data = toClipboardData(row);
  if (sheet.device || row.definition) {
    const { definition, registers, bitNames, bitComments } = row;
    data.linked = {
      definition,
      registers,
      bitNames,
      bitComments,
      registerValues: row.registerValues,
      type: sheet.type,
      device: sheet.device,
    };
  }
  return data;
}
