import { createMamepError, fail, ok, type DevicePdu } from "@mamep2026/domain";
import { appendCrc, crc16Modbus } from "@mamep2026/protocol-modbus";
import type { FrameParser } from "./codec";

/** Build standard transport framing; vendor commands remain opaque PDU bytes. */
export function devicePduFrame(
  request: DevicePdu,
  unit: number,
  tcp: boolean,
  transaction: number,
): Uint8Array {
  if (!tcp) return appendCrc(Uint8Array.from([unit, ...request.pdu]));
  const frame = new Uint8Array(7 + request.pdu.length);
  const view = new DataView(frame.buffer);
  view.setUint16(0, transaction);
  view.setUint16(4, request.pdu.length + 1);
  frame[6] = unit;
  frame.set(request.pdu, 7);
  return frame;
}

/** Bounded incremental RTU/TCP parser. Stale addresses and TCP transactions are discarded. */
export function devicePduParser(
  request: DevicePdu,
  unit: number,
  tcp: boolean,
  transaction: number,
): FrameParser {
  const buffer: number[] = [];
  const invalid = (message: string) => ({
    done: true as const,
    frame: Uint8Array.from(buffer),
    outcome: fail(
      createMamepError({
        code: "DEVICE_RESPONSE_INVALID",
        category: "protocol",
        userMessageKey: "errors.internal",
        technicalMessage: message,
        retryable: false,
      }),
    ),
  });
  return {
    push(chunk) {
      if (buffer.length + chunk.length > 4096)
        return invalid("Response buffer exceeds the limit.");
      buffer.push(...chunk);
      for (;;) {
        const start = tcp ? 7 : 1;
        if (buffer.length < start + 1) return { done: false };
        let frameSize = 0;
        if (tcp) {
          const length = (buffer[4] ?? 0) * 256 + (buffer[5] ?? 0);
          if (buffer[2] !== 0 || buffer[3] !== 0 || length < 2 || length > 254)
            return invalid("Invalid MBAP header.");
          frameSize = 6 + length;
          if (buffer.length < frameSize) return { done: false };
          if (
            (buffer[0] ?? 0) * 256 + (buffer[1] ?? 0) !== transaction ||
            buffer[6] !== unit
          ) {
            buffer.splice(0, frameSize);
            continue;
          }
        } else if (buffer[0] !== unit) {
          buffer.shift();
          continue;
        }
        const fc = buffer[start];
        const exception = fc === ((request.pdu[0] ?? 0) | 0x80);
        if (!exception && fc !== request.pdu[0]) {
          if (tcp) return invalid("Unexpected response function.");
          buffer.shift();
          continue;
        }
        let pduSize = exception ? 2 : 0;
        if (!exception) {
          let waiting = false;
          for (const rule of request.response) {
            if (rule.match !== undefined) {
              if (buffer.length <= start + rule.match.offset) {
                waiting = true;
                continue;
              }
              if (buffer[start + rule.match.offset] !== rule.match.value)
                continue;
            }
            pduSize = rule.size;
            if (rule.lengthField !== undefined) {
              const { offset, bytes, endian } = rule.lengthField;
              if (buffer.length < start + offset + bytes)
                return { done: false };
              const first = buffer[start + offset] ?? 0;
              const second = buffer[start + offset + 1] ?? 0;
              pduSize +=
                bytes === 1
                  ? first
                  : endian === "big"
                    ? first * 256 + second
                    : second * 256 + first;
            }
            break;
          }
          if (pduSize === 0 && waiting) return { done: false };
          if (pduSize < 1 || pduSize > 253)
            return invalid(
              "Response length does not match the declared rules.",
            );
        }
        if (tcp && frameSize !== start + pduSize)
          return invalid("PDU and MBAP lengths disagree.");
        if (!tcp) frameSize = start + pduSize + 2;
        if (buffer.length < frameSize) return { done: false };
        const frame = Uint8Array.from(buffer.slice(0, frameSize));
        if (
          !tcp &&
          crc16Modbus(frame, 0, frame.length - 2) !==
            ((frame[frame.length - 2] ?? 0) |
              ((frame[frame.length - 1] ?? 0) << 8))
        )
          return invalid("Response CRC is invalid.");
        return {
          done: true,
          frame,
          outcome: ok(
            exception
              ? { kind: "exception", exceptionCode: frame[start + 1] ?? 0 }
              : {
                  kind: "read",
                  values: Array.from(frame.slice(start, start + pduSize)),
                },
          ),
        };
      }
    },
  };
}
