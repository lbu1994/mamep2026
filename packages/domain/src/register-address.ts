/**
 * 寄存器地址按表的位宽和步长校验，核心表缺省使用 16 位、步长 1。
 * data-conversion 负责地址显示。
 */
import { createMamepError, type MamepError } from "./errors";
import { fail, ok, type Result } from "./result";

export interface RegisterAddressLayout {
  bits: 16 | 32;
  stride: 1 | 2;
  /** Accept a shorter hex draft for a scalar row and pad it at commit. */
  padShortHex?: boolean | undefined;
  /** Fixed-width big-endian scalar rows. The first option is the new-row default. */
  scalarTypes?: { type: string; label: string }[] | undefined;
}

export const scalarTypePattern = /^be:(?:(?:int|uint|hex|bin)(?:8|16|32|64)|float(?:32|64))$/;

export function scalarWidth(type: string): number {
  if (!scalarTypePattern.test(type)) return 0;
  return Number(type.match(/\d+$/)?.[0]);
}

export function declaredScalarWidth(layout: RegisterAddressLayout | undefined, type: string): number {
  return layout?.scalarTypes?.some(option => option.type === type) ? scalarWidth(type) : 0;
}

export function alignAddress(address: number, bytes: number): number {
  return address - address % bytes;
}

export const DEFAULT_ADDRESS_LAYOUT: Readonly<RegisterAddressLayout> = { bits: 16, stride: 1 };

export function registerRangeFits(start: number, count: number, layout = DEFAULT_ADDRESS_LAYOUT): boolean {
  return Number.isInteger(start) && start >= 0 && Number.isInteger(count) && count > 0 &&
    start + count * layout.stride <= 2 ** layout.bits;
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
