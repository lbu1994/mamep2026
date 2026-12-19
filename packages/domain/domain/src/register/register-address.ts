/**
 * 寄存器地址按表的位宽和步长校验，核心表缺省使用 16 位、步长 1。
 * data-conversion 负责地址显示。
 */
import { createMamepError, type MamepError } from "../errors";
import { fail, ok, type Result } from "../result";

export interface RegisterAddressLayout {
  bits: 16 | 32;
  stride: 1 | 2;
  /** A sub-unit address selects its containing unit when checking the covered range. */
  containingUnit?: boolean | undefined;
  /** Accept a shorter hex draft for a scalar row and pad it at commit. */
  padShortHex?: boolean | undefined;
  /** New-row default data type; `scalarTypes[0]` wins when both are present. */
  defaultDataType?: string | undefined;
  /**
   * Scalar rows. Each type is a plugin data type (`<pluginId>:<typeId>`), which
   * decides its own unit count and text conversion. The first option is the new-row default.
   */
  scalarTypes?: { type: string; label: string }[] | undefined;
}

/** 插件标量类型 ID：`<pluginId>:<typeId>`，两段均为小写字母、数字与连字符。 */
export const pluginScalarTypePattern = /^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/;

/** 行的数据类型是否由该表的标量声明提供（标量行只能从表声明中选类型）。 */
export function declaresScalarType(layout: RegisterAddressLayout | undefined, type: string): boolean {
  return layout?.scalarTypes?.some(option => option.type === type) === true;
}

export const DEFAULT_ADDRESS_LAYOUT: Readonly<RegisterAddressLayout> = { bits: 16, stride: 1 };

export function registerRangeFits(start: number, count: number, layout = DEFAULT_ADDRESS_LAYOUT): boolean {
  const firstUnit = layout.containingUnit ? start - (start % layout.stride) : start;
  return Number.isInteger(start) && start >= 0 && Number.isInteger(count) && count > 0 &&
    firstUnit + count * layout.stride <= 2 ** layout.bits;
}

export class RegisterAddress {
  readonly value: number;

  private constructor(value: number) {
    this.value = value;
  }

  static create(input: unknown, layout = DEFAULT_ADDRESS_LAYOUT): Result<RegisterAddress> {
    if (typeof input !== "number" || !Number.isInteger(input)) {
      const error: MamepError = createMamepError({
        code: "REGISTER_ADDRESS_INVALID",
        category: "validation",
        userMessageKey: "errors.registerAddressInvalid",
        technicalMessage: `register address must be an integer, got ${String(input)}`,
      });
      return fail(error);
    }
    if (!(layout.scalarTypes ? input >= 0 && input < 2 ** layout.bits : registerRangeFits(input, 1, layout))) {
      return fail(
        createMamepError({
          code: "REGISTER_ADDRESS_OUT_OF_RANGE",
          category: "validation",
          userMessageKey: "errors.registerAddressOutOfRange",
          technicalMessage: `register address must be within the ${layout.bits}-bit address space, got ${input}`,
        }),
      );
    }
    return ok(new RegisterAddress(input));
  }
}
