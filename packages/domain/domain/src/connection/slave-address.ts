/**
 * Modbus RTU 从站地址：已确认允许范围 0~255。
 * 从站地址 0 在 RTU 下为广播语义：仅允许广播写入（FC10/FC0F），不读取、不轮询、不回读、不自动重试。
 */
import { createMamepError, type MamepError } from "../errors";
import { fail, ok, type Result } from "../result";

export class SlaveAddress {
  readonly value: number;

  private constructor(value: number) {
    this.value = value;
  }

  static create(input: unknown): Result<SlaveAddress> {
    if (typeof input !== "number" || !Number.isInteger(input)) {
      const error: MamepError = createMamepError({
        code: "SLAVE_ADDRESS_INVALID",
        category: "validation",
        userMessageKey: "errors.slaveAddressInvalid",
        technicalMessage: `slave address must be an integer, got ${String(input)}`,
      });
      return fail(error);
    }
    if (input < 0 || input > 255) {
      return fail(
        createMamepError({
          code: "SLAVE_ADDRESS_OUT_OF_RANGE",
          category: "validation",
          userMessageKey: "errors.slaveAddressOutOfRange",
          technicalMessage: `slave address must be within 0..255, got ${input}`,
        }),
      );
    }
    return ok(new SlaveAddress(input));
  }
}
