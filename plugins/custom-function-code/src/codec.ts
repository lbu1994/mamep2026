/** 自定义 65H/66H 功能码示例。插件提供 PDU，宿主完成 RTU 或 TCP 封装。 */
import type {
  CodecDecodedResponse,
  CodecExpect,
  CodecReadRequest,
  CodecWriteRequest,
  ModbusPduCodec,
} from "@mamep2026/communication";
import type { MamepError, Result } from "@mamep2026/domain";
import { createMamepError, fail, ok } from "@mamep2026/domain";

/** 自定义读功能码（示例）。 */
export const CUSTOM_READ_FUNCTION = 0x65;
/** 自定义写功能码（示例）。 */
export const CUSTOM_WRITE_FUNCTION = 0x66;
/** 示例读数量上限。 */
export const CUSTOM_MAX_READ = 64;
/** 示例写数量上限。 */
export const CUSTOM_MAX_WRITE = 64;

function customError(code: string, technicalMessage: string): MamepError {
  return createMamepError({
    code,
    category: "protocol",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.internal",
    technicalMessage,
  });
}

export class CustomFunctionCodec implements ModbusPduCodec {
  readonly transport = "modbus";
  readonly protocolId = "custom-function-code";
  readonly maxRead = CUSTOM_MAX_READ;
  readonly maxWrite = CUSTOM_MAX_WRITE;

  /** 0x65：slave + 65 + addr(2) + quantity(2) + CRC。 */
  encodeRead(req: CodecReadRequest): Uint8Array {
    const quantity = req.addresses.length;
    if (quantity < 1 || quantity > this.maxRead) {
      throw customError(
        "CUSTOM_QUANTITY_OUT_OF_RANGE",
        `custom read quantity out of range: ${quantity}`,
      );
    }
    const startAddress = req.addresses[0] ?? 0;
    const body = Uint8Array.from([
      CUSTOM_READ_FUNCTION,
      (startAddress >> 8) & 0xff,
      startAddress & 0xff,
      (quantity >> 8) & 0xff,
      quantity & 0xff,
    ]);
    return body;
  }

  /** 0x66：slave + 66 + addr(2) + quantity(2) + byteCount + data + CRC。 */
  encodeWrite(req: CodecWriteRequest): Uint8Array {
    const quantity = req.entries.length;
    if (quantity < 1 || quantity > this.maxWrite) {
      throw customError(
        "CUSTOM_QUANTITY_OUT_OF_RANGE",
        `custom write quantity out of range: ${quantity}`,
      );
    }
    const startAddress = req.entries[0]?.address ?? 0;
    const body = new Uint8Array(6 + quantity * 2);
    body[0] = CUSTOM_WRITE_FUNCTION;
    body[1] = (startAddress >> 8) & 0xff;
    body[2] = startAddress & 0xff;
    body[3] = (quantity >> 8) & 0xff;
    body[4] = quantity & 0xff;
    body[5] = quantity * 2;
    for (let i = 0; i < quantity; i += 1) {
      const value = req.entries[i]?.value ?? 0;
      body[6 + i * 2] = (value >> 8) & 0xff;
      body[7 + i * 2] = value & 0xff;
    }
    return body;
  }

  responseLength(expect: CodecExpect) {
    return [{ size: expect.kind === "read" ? 2 + 2 * expect.request.addresses.length : 5 }];
  }

  decodeResponse(
    frame: Uint8Array,
    expect: CodecExpect,
  ): Result<CodecDecodedResponse> {
    const expectedFunction =
      expect.kind === "read" ? CUSTOM_READ_FUNCTION : CUSTOM_WRITE_FUNCTION;
    if (frame.length < 2) {
      return fail(
        customError(
          "CUSTOM_FRAME_TOO_SHORT",
          `frame too short: ${frame.length}`,
        ),
      );
    }
    const functionCode = frame[0] ?? 0;
    if (functionCode === (expectedFunction | 0x80)) {
      return ok({ kind: "exception", exceptionCode: frame[1] ?? 0 });
    }
    if (functionCode !== expectedFunction) {
      return fail(
        customError(
          "CUSTOM_FUNCTION_MISMATCH",
          `function mismatch: expected ${expectedFunction.toString(16)}, got ${functionCode.toString(16)}`,
        ),
      );
    }
    if (expect.kind === "read") {
      const quantity = expect.request.addresses.length;
      const byteCount = frame[1] ?? -1;
      if (byteCount !== quantity * 2 || frame.length !== 2 + byteCount) {
        return fail(
          customError(
            "CUSTOM_BYTE_COUNT_MISMATCH",
            `byte count mismatch: ${byteCount} != ${quantity * 2}`,
          ),
        );
      }
      const values: number[] = [];
      for (let i = 0; i < quantity; i += 1) {
        const hi = frame[2 + i * 2] ?? 0;
        const lo = frame[3 + i * 2] ?? 0;
        values.push((hi << 8) | lo);
      }
      return ok({ kind: "read", values });
    }
    // 写正常响应：echo address + quantity（固定 8 字节）。
    if (frame.length !== 5) {
      return fail(
        customError(
          "CUSTOM_INVALID_LENGTH",
          `write frame must be 8 bytes, got ${frame.length}`,
        ),
      );
    }
    const respAddress = ((frame[1] ?? 0) << 8) | (frame[2] ?? 0);
    const respQuantity = ((frame[3] ?? 0) << 8) | (frame[4] ?? 0);
    const expectedAddress = expect.request.entries[0]?.address ?? 0;
    const expectedQuantity = expect.request.entries.length;
    if (respAddress !== expectedAddress || respQuantity !== expectedQuantity) {
      return fail(
        customError(
          "CUSTOM_ECHO_MISMATCH",
          `echo mismatch: ${respAddress}/${respQuantity} != ${expectedAddress}/${expectedQuantity}`,
        ),
      );
    }
    return ok({ kind: "write" });
  }

}
