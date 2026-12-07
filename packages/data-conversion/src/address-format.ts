/**
 * 寄存器地址格式化与草稿解析（docs/AGENTS.md §16.6、§17.2）。
 * - HEX：按地址位宽显示大写十六进制；输入只接受十六进制字符（不接受 0x 前缀）；
 * - DEC：显示十进制；输入仅接受表地址空间内的十进制数字（超范围报错）；
 * - 范围行：支持 `start-end`（HEX `0400-0401` / DEC `1000-1001`），
 *   解析为 { value: 起始地址, count: 覆盖寄存器数 }；
 * - 校验失败必须返回结构化错误，调用方保留用户输入（不得清空）。
 */
import {
  createMamepError,
  DEFAULT_ADDRESS_LAYOUT,
  MAX_ROW_REGISTER_COUNT,
  registerRangeFits,
  type RegisterRadix,
  type Result,
} from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";

/** 按进制格式化地址值：HEX 按位宽大写补零；DEC 十进制（不补零）。 */
export function formatRegisterAddress(
  value: number,
  radix: RegisterRadix,
  layout = DEFAULT_ADDRESS_LAYOUT,
): string {
  if (radix === "hex") {
    return value.toString(16).toUpperCase().padStart(layout.bits / 4, "0");
  }
  return String(value);
}

/** 按进制格式化地址范围：HEX "0400-0401"；DEC "1000-1001"；count=1 时即单地址。 */
export function formatRegisterAddressRange(
  value: number,
  count: number,
  radix: RegisterRadix,
  layout = DEFAULT_ADDRESS_LAYOUT,
): string {
  if (layout.scalarTypes) return formatRegisterAddress(value, "hex", layout);
  if (count <= 1) return formatRegisterAddress(value, radix, layout);
  return `${formatRegisterAddress(value, radix, layout)}-${formatRegisterAddress(
    value + (count - 1) * layout.stride,
    radix,
    layout,
  )}`;
}

/** 解析后的地址：起始地址 + 覆盖的连续寄存器数（范围行）。 */
export interface ParsedRegisterAddress {
  value: number;
  count: number;
}

/** 解析地址草稿：空白返回 null（不发送请求）；非法返回结构化错误。 */
export function parseRegisterAddressDraft(
  text: string,
  radix: RegisterRadix,
  layout = DEFAULT_ADDRESS_LAYOUT,
): Result<ParsedRegisterAddress | null> {
  const trimmed = text.trim();
  if ((layout.scalarTypes ? text : trimmed) === "") return ok(null);

  if (layout.scalarTypes) {
    const digits = layout.bits / 4;
    if (text.length > digits || (!layout.padShortHex && text.length !== digits) || /[^0-9a-f]/i.test(text)) {
      return fail(createMamepError({
        code: "ADDRESS_FIXED_HEX",
        category: "validation",
        userMessageKey: layout.padShortHex ? "errors.addressSingleHex" : "errors.addressFixedHex",
        technicalMessage: `Expected ${layout.padShortHex ? "1 to " : ""}${digits} hexadecimal digits`,
      }));
    }
    return ok({ value: Number.parseInt(text, 16), count: 1 });
  }
  const parts = trimmed.split("-");
  if (parts.length === 1) {
    const single = parseAddressPart(parts[0] ?? "", radix, layout);
    if (!single.ok) return single;
    return ok({ value: single.value, count: 1 });
  }
  if (parts.length === 2) {
    const start = parseAddressPart(parts[0] ?? "", radix, layout);
    if (!start.ok) return start;
    const end = parseAddressPart(parts[1] ?? "", radix, layout);
    if (!end.ok) return end;
    if (end.value < start.value) {
      return fail(
        createMamepError({
          code: "ADDRESS_RANGE_REVERSED",
          category: "validation",
          userMessageKey: "errors.addressRangeReversed",
          technicalMessage: `range end before start: ${JSON.stringify(text)}`,
        }),
      );
    }
    const count = (end.value - start.value) / layout.stride + 1;
    if (!Number.isInteger(count) || count > MAX_ROW_REGISTER_COUNT) {
      return fail(createMamepError({
        code: "ADDRESS_RANGE_INVALID", category: "validation",
        userMessageKey: "errors.addressRangeInvalid",
        technicalMessage: `invalid register count for stride ${layout.stride}: ${count}`,
      }));
    }
    return ok({ value: start.value, count });
  }
  return fail(
    createMamepError({
      code: "ADDRESS_INVALID_CHARACTERS",
      category: "validation",
      userMessageKey: "errors.addressInvalidCharacters",
      technicalMessage: `address range must be start-end: ${JSON.stringify(text)}`,
    }),
  );
}

/** 解析并验证单个寄存器的起始地址。 */
function parseAddressPart(part: string, radix: RegisterRadix, layout: typeof DEFAULT_ADDRESS_LAYOUT): Result<number> {
  if (radix === "hex") {
    if (!/^[0-9a-fA-F]+$/.test(part)) {
      return fail(
        createMamepError({
          code: "ADDRESS_INVALID_CHARACTERS",
          category: "validation",
          userMessageKey: "errors.addressInvalidCharacters",
          technicalMessage: `address draft contains invalid characters: ${JSON.stringify(part)}`,
        }),
      );
    }
    if (part.length > layout.bits / 4) {
      return fail(
        createMamepError({
          code: "ADDRESS_TOO_LONG",
          category: "validation",
          userMessageKey: "errors.addressTooLong",
          technicalMessage: `address draft has more than ${layout.bits / 4} hex digits: ${JSON.stringify(part)}`,
        }),
      );
    }
  } else if (!/^[0-9]+$/.test(part)) {
    return fail(
      createMamepError({
        code: "ADDRESS_INVALID_CHARACTERS",
        category: "validation",
        userMessageKey: "errors.addressInvalidCharacters",
        technicalMessage: `address draft contains invalid characters: ${JSON.stringify(part)}`,
      }),
    );
  }
  const value = Number.parseInt(part, radix === "dec" ? 10 : 16);
  if (!registerRangeFits(value, 1, layout)) {
    return fail(
      createMamepError({
        code: "ADDRESS_OUT_OF_RANGE",
        category: "validation",
        userMessageKey: "errors.addressOutOfRange",
        technicalMessage: `address draft exceeds ${layout.bits}-bit address space: ${JSON.stringify(part)}`,
      }),
    );
  }
  return ok(value);
}
