/**
 * 地址提交与 Address Adjust（docs/AGENTS.md §17.2）。
 * - 编辑态 addressDraft 与提交值 addressValue 分离；
 * - 校验失败保留用户输入并返回结构化错误；
 * - 成功提交后按进制规范化：HEX 4 位大写补零；DEC 去前导零（不再保留
 *   用户原文）；范围行两端各自规范化；空输入归一为 ""；
 * - 范围行：draft 支持 `start-end`，提交后更新 registerCount（覆盖寄存器数）；
 * - Address Adjust（插件插件外部化）：表级 addressTransform 配置
 *   → 运行时变换 apply，ON 时发送地址 = 用户地址 − 1（0 下溢报错），日志记录双地址。
 *   变换本身由随应用分发的 `@mamep2026/address-adjust` 插件提供（经应用装配点注入 resolver；
 *   核心不再内置任何厂商/适配变换）。
 */
import {
  RegisterAddress,
  type AddressTransform,
  type AddressTransformConfig,
  type RegisterRadix,
  type RegisterRow,
  type Result,
} from "@mamep2026/domain";
import { ok } from "@mamep2026/domain";
import {
  formatRegisterAddressRange,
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
): Result<RegisterRow> {
  const parsed = parseRegisterAddressDraft(draft, radix);
  if (!parsed.ok) return parsed;
  const parsedValue = parsed.value;
  const addressResult =
    parsedValue === null ? null : RegisterAddress.create(parsedValue.value);
  if (addressResult !== null && !addressResult.ok) return addressResult;
  const count = parsedValue === null ? 1 : parsedValue.count;
  // 规范化：HEX 4 位大写补零；DEC 去前导零；范围行两端各自规范化；空输入归一为 ""。
  const normalizedDraft =
    parsedValue === null
      ? ""
      : formatRegisterAddressRange(parsedValue.value, count, radix);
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
    registerValues: count === row.registerCount ? row.registerValues : null,
    // 子行元数据按索引保留/截断/补齐（不随值清空）。
    registers: resizeRegisters(row, count),
    // 位级注释/名称按寄存器序号保留/截断/补齐（不随值清空）。
    bitComments: resizeBitComments(row.bitComments, count),
    bitNames: resizeBitNames(row.bitNames, count),
    updatedAt: Date.now(),
  });
}

/** 校验行「范围长度 × 类型合法集」：不匹配时禁止读写并在类型列报错。 */
export function isRowTypeCountValid(
  row: Pick<RegisterRow, "dataType" | "registerCount">,
): boolean {
  return isValidRegisterCount(row.dataType, row.registerCount);
}

/** 类型列校验错误（范围长度与类型合法集不匹配）：null=合法。 */
export function rowTypeCountError(
  row: Pick<RegisterRow, "dataType" | "registerCount">,
): { messageKey: string; detail: string } | null {
  if (isRowTypeCountValid(row)) return null;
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
): Result<number> {
  return transform === null ? ok(userAddress) : transform.apply(userAddress);
}
