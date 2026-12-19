import { createMamepError, fail, ok, type DevicePdu } from "@mamep2026/domain";
import { buildRtuFrame, buildTcpFrame, decodeRtuEnvelope, decodeTcpEnvelope } from "@mamep2026/protocol-modbus";
import type { FrameParser } from "./codec";

/** Build standard transport framing; vendor commands remain opaque PDU bytes. */
export function devicePduFrame(
  request: DevicePdu,
  unit: number,
  tcp: boolean,
  transaction: number,
): Uint8Array {
  const pdu = Uint8Array.from(request.pdu);
  return tcp ? buildTcpFrame(transaction, unit, pdu) : buildRtuFrame(unit, pdu);
}

/** Bounded incremental RTU/TCP parser. Stale addresses and TCP transactions are discarded. */
export function devicePduParser(
  request: DevicePdu,
  unit: number,
  tcp: boolean,
  transaction: number,
  resync = false,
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
          if (buffer[2] !== 0 || buffer[3] !== 0 || length < 2 || length > 254) {
            if (!resync) return invalid("Invalid MBAP header.");
            buffer.shift();
            continue;
          }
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
          if (tcp) {
            if (!resync) return invalid("Unexpected response function.");
            buffer.splice(0, frameSize);
            continue;
          }
          buffer.shift();
          continue;
        }
        let pduSize = exception ? 2 : 0;
        if (!exception) {
          let waiting = false;
          for (const rule of request.response) {
            if (rule.match !== undefined) {
              if ((tcp ? frameSize : buffer.length) <= start + rule.match.offset) {
                waiting = true;
                continue;
              }
              if (buffer[start + rule.match.offset] !== rule.match.value)
                continue;
            }
            pduSize = rule.size;
            if (rule.lengthField !== undefined) {
              const { offset, bytes, endian } = rule.lengthField;
              if ((tcp ? frameSize : buffer.length) < start + offset + bytes)
                return tcp ? invalid("Truncated PDU length field.") : { done: false };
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
          if (pduSize === 0 && waiting)
            return tcp ? invalid("Truncated PDU discriminator.") : { done: false };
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
        const decoded = tcp
          ? decodeTcpEnvelope(frame, { transactionId: transaction, unitId: unit })
          : decodeRtuEnvelope(frame, { slaveAddress: unit });
        if (!decoded.ok && resync) {
          buffer.shift();
          continue;
        }
        buffer.splice(0, frameSize);
        if (!decoded.ok) return { done: true, frame, outcome: decoded };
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
