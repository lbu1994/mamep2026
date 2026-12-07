/**
 * 地址提交与 Address Adjust（docs/AGENTS.md §17.2）。
 * - 编辑态 addressDraft 与提交值 addressValue 分离；
 * - 校验失败保留用户输入并返回结构化错误；
 * - 成功提交后按进制规范化：HEX 4 位大写补零；DEC 去前导零（不再保留
 *   用户原文）；范围行两端各自规范化；空输入归一为 ""；
 * - 范围行：draft 支持 `start-end`，提交后更新 registerCount（覆盖寄存器数）；
 * - 每张表的地址变换由该表选中的已激活插件提供。
 */
import {
  RegisterAddress,
  alignAddress,
  declaredScalarWidth,
  type RegisterAddressLayout,
  DEFAULT_ADDRESS_LAYOUT,
  type AddressTransform,
  type AddressTransformConfig,
  type RegisterRadix,
  type RegisterRow,
  type Result,
} from "@mamep2026/domain";
import { ok } from "@mamep2026/domain";
import {
  formatRegisterAddressRange,
  formatScalar,
  isValidRegisterCount,
  isUnixTimestampType,
  parseTimestampWords,
  formatTimestampWords,
  parseRegisterAddressDraft,
} from "@mamep2026/data-conversion";
import { resizeRegisters } from "./child-register";
import { resizeBitComments, resizeBitNames } from "./bit-register";

/** 提交地址草稿：更新 addressValue + registerCount；draft 保留（不因校验清空），成功提交按进制归一化。 */
export function commitAddress(
  row: RegisterRow,
  draft: string,
  radix: RegisterRadix,
  layout = DEFAULT_ADDRESS_LAYOUT,
): Result<RegisterRow> {
  const parsed = parseRegisterAddressDraft(draft, radix, layout);
  if (!parsed.ok) return parsed;
  const width = declaredScalarWidth(layout, row.dataType);
  const parsedValue = width && parsed.value
    ? { value: alignAddress(parsed.value.value, width / 8), count: Math.ceil(width / 16) }
    : parsed.value;
  const addressResult =
    parsedValue === null ? null : RegisterAddress.create(parsedValue.value, layout);
  if (addressResult !== null && !addressResult.ok) return addressResult;
  const count = parsedValue === null ? Math.max(1, Math.ceil(width / 16)) : parsedValue.count;
  // 规范化：HEX 4 位大写补零；DEC 去前导零；范围行两端各自规范化；空输入归一为 ""。
  const normalizedDraft =
    parsedValue === null
      ? ""
      : formatRegisterAddressRange(parsedValue.value, count, radix, layout);
  let cellText = row.cellText;
  if (isUnixTimestampType(row.dataType) && count !== row.registerCount && cellText !== "") {
    const parsedText = parseTimestampWords(cellText, count);
    if (parsedText.ok) {
      const formatted = formatTimestampWords(parsedText.value);
      if (formatted.ok) cellText = formatted.value;
    }
  }
  return ok({
    ...row,
    cellText,
    addressDraft: normalizedDraft,
    addressValue: addressResult === null ? null : addressResult.value,
    registerCount: count,
    // 范围长度变化时旧读值不再对齐，清空 registerValues。
    registerValues: count === row.registerCount && (!width || addressResult?.value.value === row.addressValue?.value) ? row.registerValues : null,
    // 子行元数据按索引保留/截断/补齐（不随值清空）。
    registers: resizeRegisters(row, count),
    // 位级注释/名称按寄存器序号保留/截断/补齐（不随值清空）。
    bitComments: resizeBitComments(row.bitComments, count),
    bitNames: resizeBitNames(row.bitNames, count),
    updatedAt: Date.now(),
  });
}

/** A user type change can adjust the address and word count. Preserve uncorrected drafts for repair. */
export function retargetScalarRow(row: RegisterRow, dataType: string, layout: typeof DEFAULT_ADDRESS_LAYOUT): RegisterRow {
  const width = declaredScalarWidth(layout, dataType);
  if (!width) return row;
  const next = {
    ...row, dataType, registerCount: Math.ceil(width / 16), registerValues: null,
  };
  const aligned = commitAddress(next, row.addressDraft, "hex", layout);
  if (!aligned.ok) return { ...next, addressValue: null, pollingEnabled: false };
  const raw = row.registerValues;
  if (raw?.length !== next.registerCount || row.addressValue?.value !== aligned.value.addressValue?.value ||
      declaredScalarWidth(layout, row.dataType) < width) return aligned.value;
  const formatted = formatScalar(raw.map(word => word.value), dataType, row.addressValue?.value ?? 0);
  return formatted.ok ? { ...aligned.value, cellText: formatted.value, registerValues: raw } : aligned.value;
}

/** 校验行「范围长度 × 类型合法集」：不匹配时禁止读写并在类型列报错。 */
export function isRowTypeCountValid(
  row: Pick<RegisterRow, "dataType" | "registerCount">,
  layout?: RegisterAddressLayout,
): boolean {
  const width = declaredScalarWidth(layout, row.dataType);
  return width ? row.registerCount === Math.ceil(width / 16) : isValidRegisterCount(row.dataType, row.registerCount);
}

/** 类型列校验错误（范围长度与类型合法集不匹配）：null=合法。 */
export function rowTypeCountError(
  row: Pick<RegisterRow, "dataType" | "registerCount">,
  layout?: RegisterAddressLayout,
): { messageKey: string; detail: string } | null {
  if (isRowTypeCountValid(row, layout)) return null;
  return {
    messageKey: "errors.dataInvalidRegisterCount",
    detail: "DATA_INVALID_REGISTER_COUNT",
  };
}

/** 由表的 addressTransform 配置解析运行时变换（enabled 时按 transformId 查）；null=不调整。 */
export function resolveSheetAddressTransform(
  config: AddressTransformConfig | null,
  resolve: (transformId: string) => AddressTransform | null = () => null,
): AddressTransform | null {
  if (config === null || !config.enabled) return null;
  return resolve(config.transformId);
}

/** 应用地址变换：null=不调整直接返回；否则变换 apply（0 下溢等失败返回结构化错误）。 */
export function applyAddressTransform(
  userAddress: number,
  transform: AddressTransform | null,
  parameters?: AddressTransformConfig["parameters"],
): Result<number> {
  return transform === null ? ok(userAddress) : transform.apply(userAddress, parameters);
}
