/**
 * 安川 MEMOBUS 协议编解码器（插件）。
 * 实现功能码 67 + 辅助功能码 010D（非连续读 ≤120）/ 010E（非连续写 ≤60）。
 * 帧结构见 docs/安川MEMOBUS公开协议参考.md §1~§2。
 *
 * 此处只处理 PDU；宿主负责 RTU/TCP 封装。
 */
import type {
  CodecDecodedResponse,
  CodecExpect,
  CodecReadRequest,
  CodecWriteRequest,
  ModbusPduCodec,
} from "@mamep2026/communication";
import type { MamepError, Result } from "@mamep2026/domain";
import { createMamepError, fail, ok } from "@mamep2026/domain";

/** 功能码 67：非连续读写（手册 §1/§2）。 */
export const MEMOBUS_FUNCTION = 0x67;
/** 辅助功能码：非连续读。 */
export const MEMOBUS_SUB_READ = 0x010d;
/** 辅助功能码：非连续写。 */
export const MEMOBUS_SUB_WRITE = 0x010e;
/** 非连续读数量上限（手册表 6.20 错误码 03 说明：1~120）。 */
export const MEMOBUS_MAX_READ = 120;
/** 非连续写数量上限（手册表 6.20 错误码 03 说明：1~60）。 */
export const MEMOBUS_MAX_WRITE = 60;

function memobusError(code: string, technicalMessage: string): MamepError {
  return createMamepError({
    code,
    category: "modbus-exception",
    severity: "warning",
    retryable: false,
    userMessageKey: "errors.modbusException",
    technicalMessage,
  });
}


export class MemobusCodec implements ModbusPduCodec {
  readonly transport = "modbus";
  readonly protocolId = "yaskawa-memobus-non-contiguous-rw";
  readonly maxRead = MEMOBUS_MAX_READ;
  readonly maxWrite = MEMOBUS_MAX_WRITE;

  /** 67/010D：67 + 010D + 数据个数(2) + 寄存器编号×N。 */
  encodeRead(req: CodecReadRequest): Uint8Array {
    const count = req.addresses.length;
    if (count < 1 || count > MEMOBUS_MAX_READ) {
      throw memobusError(
        "MEMOBUS_QUANTITY_OUT_OF_RANGE",
        `memobus read count out of range: ${count}`,
      );
    }
    const body = new Uint8Array(5 + count * 2);
    body[0] = MEMOBUS_FUNCTION;
    body[1] = 0x01;
    body[2] = MEMOBUS_SUB_READ & 0xff;
    body[3] = (count >> 8) & 0xff;
    body[4] = count & 0xff;
    for (let i = 0; i < count; i += 1) {
      const address = req.addresses[i] ?? 0;
      body[5 + i * 2] = (address >> 8) & 0xff;
      body[6 + i * 2] = address & 0xff;
    }
    return body;
  }

  /** 67/010E：67 + 010E + 数据个数(2) + 字节数(2，＝个数×2) + （编号+数据）×N。 */
  encodeWrite(req: CodecWriteRequest): Uint8Array {
    const count = req.entries.length;
    if (count < 1 || count > MEMOBUS_MAX_WRITE) {
      throw memobusError(
        "MEMOBUS_QUANTITY_OUT_OF_RANGE",
        `memobus write count out of range: ${count}`,
      );
    }
    const body = new Uint8Array(7 + count * 4);
    body[0] = MEMOBUS_FUNCTION;
    body[1] = 0x01;
    body[2] = MEMOBUS_SUB_WRITE & 0xff;
    body[3] = (count >> 8) & 0xff;
    body[4] = count & 0xff;
    body[5] = 0x00;
    body[6] = (count * 2) & 0xff; // 字节数 = 数据个数 × 2（手册 §2.1 注）。
    for (let i = 0; i < count; i += 1) {
      const entry = req.entries[i];
      if (entry === undefined) continue;
      body[7 + i * 4] = (entry.address >> 8) & 0xff;
      body[8 + i * 4] = entry.address & 0xff;
      body[9 + i * 4] = (entry.value >> 8) & 0xff;
      body[10 + i * 4] = entry.value & 0xff;
    }
    return body;
  }

  /**
   * 向宿主声明正常响应的 PDU 长度；异常 PDU 为 E7 和一个错误码。
   */
  responseLength(expect: CodecExpect) {
    return [{ size: expect.kind === "read" ? 5 + 2 * expect.request.addresses.length : 5 }];
  }

  decodeResponse(
    frame: Uint8Array,
    expect: CodecExpect,
  ): Result<CodecDecodedResponse> {
    if (frame.length < 2) {
      return fail(
        memobusError(
          "MEMOBUS_FRAME_TOO_SHORT",
          `frame too short: ${frame.length}`,
        ),
      );
    }
    const functionCode = frame[0] ?? 0;
    if (functionCode === (MEMOBUS_FUNCTION | 0x80)) {
      return ok({ kind: "exception", exceptionCode: frame[1] ?? 0 });
    }
    if (functionCode !== MEMOBUS_FUNCTION) {
      return fail(
        memobusError(
          "MEMOBUS_FUNCTION_MISMATCH",
          `function code mismatch: ${functionCode.toString(16)}`,
        ),
      );
    }
    const sub = ((frame[1] ?? 0) << 8) | (frame[2] ?? 0);
    const expectedSub =
      expect.kind === "read" ? MEMOBUS_SUB_READ : MEMOBUS_SUB_WRITE;
    if (sub !== expectedSub) {
      return fail(
        memobusError(
          "MEMOBUS_SUB_FUNCTION_MISMATCH",
          `sub function mismatch: ${sub.toString(16)}`,
        ),
      );
    }
    if (expect.kind === "read") {
      const byteCount = ((frame[3] ?? 0) << 8) | (frame[4] ?? 0);
      const count = expect.request.addresses.length;
      if (byteCount !== count * 2) {
        return fail(
          memobusError(
            "MEMOBUS_BYTE_COUNT_MISMATCH",
            `byte count mismatch: ${byteCount} != ${count * 2}`,
          ),
        );
      }
      const values: number[] = [];
      for (let i = 0; i < count; i += 1) {
        const hi = frame[5 + i * 2] ?? 0;
        const lo = frame[6 + i * 2] ?? 0;
        values.push((hi << 8) | lo);
      }
      return ok({ kind: "read", values });
    }
    // 写正常响应：67 + 010E + 数据个数(2)（5 字节，不回显字节数/数据）。
    const count = ((frame[3] ?? 0) << 8) | (frame[4] ?? 0);
    if (count !== expect.request.entries.length) {
      return fail(
        memobusError(
          "MEMOBUS_COUNT_MISMATCH",
          `data count mismatch: ${count} != ${expect.request.entries.length}`,
        ),
      );
    }
    return ok({ kind: "write" });
  }

  mapException(exceptionCode: number): MamepError {
    return memobusError(
      `MEMOBUS_EXCEPTION_${exceptionCode.toString(16).toUpperCase().padStart(2, "0")}`,
      `memobus exception code ${exceptionCode}`,
    );
  }
}
