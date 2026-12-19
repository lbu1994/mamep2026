/**
 * 地址提交与 Address Adjust（docs/AGENTS.md §17.2）。
 * - 编辑态 addressDraft 与提交值 addressValue 分离；
 * - 校验失败保留用户输入并返回结构化错误；
 * - 成功提交后按进制规范化：HEX 4 位大写补零；DEC 去前导零（不再保留
 *   用户原文）；范围行两端各自规范化；空输入归一为 ""；
 * - 范围行：draft 支持 `start-end`，提交后更新 registerCount（覆盖寄存器数）；
 * - 标量行（表声明的插件数据类型）的寄存器数 = 该类型的单元数，地址不做对齐；
 * - 每张表的地址变换由该表选中的已激活插件提供。
 */
import {
  RegisterAddress,
  registerRangeFits,
  createMamepError,
  fail,
  declaresScalarType,
  DEFAULT_ADDRESS_LAYOUT,
  type AddressTransform,
  type AddressTransformConfig,
  type RegisterAddressLayout,
  type RegisterRadix,
  type RegisterRow,
  type Result,
} from "@mamep2026/domain";
import { ok } from "@mamep2026/domain";
import {
  createDataTypeResolver,
  formatRegisterAddressRange,
  isUnixTimestampType,
  parseTimestampWords,
  formatTimestampWords,
  parseRegisterAddressDraft,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";
import { resizeRegisters } from "../rows/child-register";
import { resizeBitComments, resizeBitNames } from "../rows/bit-register";

const builtinResolver: DataTypeResolver = createDataTypeResolver();

/** 标量行的单元数；非标量行返回 null。插件类型未注册时按 1 个单元计（与新行缺省一致）。 */
function scalarUnits(
  layout: RegisterAddressLayout | undefined,
  type: string,
  resolver: DataTypeResolver,
): number | null {
  if (!declaresScalarType(layout, type)) return null;
  return resolver.unitCount(type) ?? 1;
}

/** 提交地址草稿：更新 addressValue + registerCount；draft 保留（不因校验清空），成功提交按进制归一化。 */
export function commitAddress(
  row: RegisterRow,
  draft: string,
  radix: RegisterRadix,
  layout = DEFAULT_ADDRESS_LAYOUT,
  resolver: DataTypeResolver = builtinResolver,
): Result<RegisterRow> {
  const parsed = parseRegisterAddressDraft(draft, radix, layout);
  if (!parsed.ok) return parsed;
  const units = scalarUnits(layout, row.dataType, resolver);
  const parsedValue =
    units !== null && parsed.value ? { value: parsed.value.value, count: units } : parsed.value;
  if (units !== null && parsedValue && !registerRangeFits(parsedValue.value, units, layout)) {
    return fail(createMamepError({
      code: "REGISTER_ADDRESS_OUT_OF_RANGE",
      category: "validation",
      userMessageKey: "errors.registerAddressOutOfRange",
      technicalMessage: `Address ${parsedValue.value} leaves insufficient space for ${units} units`,
    }));
  }
  const addressResult =
    parsedValue === null ? null : RegisterAddress.create(parsedValue.value, layout);
  if (addressResult !== null && !addressResult.ok) return addressResult;
  const count = parsedValue === null ? Math.max(1, units ?? 1) : parsedValue.count;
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
    registerValues: count === row.registerCount && (units === null || addressResult?.value.value === row.addressValue?.value) ? row.registerValues : null,
    // 子行元数据按索引保留/截断/补齐（不随值清空）。
    registers: resizeRegisters(row, count),
    // 位级注释/名称按寄存器序号保留/截断/补齐（不随值清空）。
    bitComments: resizeBitComments(row.bitComments, count),
    bitNames: resizeBitNames(row.bitNames, count),
    updatedAt: Date.now(),
  });
}

/** A user type change can adjust the address and unit count. Preserve uncorrected drafts for repair. */
export function retargetScalarRow(
  row: RegisterRow,
  dataType: string,
  layout: RegisterAddressLayout,
  resolver: DataTypeResolver = builtinResolver,
): RegisterRow {
  const units = scalarUnits(layout, dataType, resolver);
  if (units === null) return row;
  const next = {
    ...row, dataType, registerCount: units, registerValues: null,
  };
  const aligned = commitAddress(next, row.addressDraft, "hex", layout, resolver);
  if (!aligned.ok) return { ...next, addressValue: null, pollingEnabled: false };
  const raw = row.registerValues;
  const previousUnits = scalarUnits(layout, row.dataType, resolver) ?? 0;
  if (raw?.length !== next.registerCount || row.addressValue?.value !== aligned.value.addressValue?.value ||
      previousUnits < units) return aligned.value;
  const cellText = resolver.formatUnits(raw.map(word => word.value), dataType, row.addressValue?.value ?? 0);
  return { ...aligned.value, cellText, registerValues: raw };
}

/** 校验行「范围长度 × 类型合法集」：不匹配时禁止读写并在类型列报错。 */
export function isRowTypeCountValid(
  row: Pick<RegisterRow, "dataType" | "registerCount">,
  layout?: RegisterAddressLayout,
  resolver: DataTypeResolver = builtinResolver,
): boolean {
  const units = scalarUnits(layout, row.dataType, resolver);
  return units !== null ? row.registerCount === units : resolver.isValidRegisterCount(row.dataType, row.registerCount);
}

/** 类型列校验错误（范围长度与类型合法集不匹配）：null=合法。 */
export function rowTypeCountError(
  row: Pick<RegisterRow, "dataType" | "registerCount">,
  layout?: RegisterAddressLayout,
  resolver: DataTypeResolver = builtinResolver,
): { messageKey: string; detail: string } | null {
  if (isRowTypeCountValid(row, layout, resolver)) return null;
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
