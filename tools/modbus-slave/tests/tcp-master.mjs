import {
  FUNCTION_READ_HOLDING,
  FUNCTION_WRITE_MULTIPLE,
  FUNCTION_WRITE_MULTIPLE_COILS,
  toHex,
} from "../src/modbus-core.mjs";
import { PROTOCOL_IDENTIFIER } from "../src/tcp-server.mjs";

// ---------------------------------------------------------------------------
// --self-test 回环自测：同进程开主站（临时端口）+ 从站，脚本化断言
// ---------------------------------------------------------------------------
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function encodeReadPdu(address, quantity = 1) {
  return Uint8Array.from([
    FUNCTION_READ_HOLDING,
    (address >> 8) & 0xff,
    address & 0xff,
    (quantity >> 8) & 0xff,
    quantity & 0xff,
  ]);
}

export function encodeWritePdu(address, value) {
  return Uint8Array.from([
    FUNCTION_WRITE_MULTIPLE,
    (address >> 8) & 0xff,
    address & 0xff,
    0x00,
    0x01,
    0x02,
    (value >> 8) & 0xff,
    value & 0xff,
  ]);
}

/** FC01/FC02/FC04/FC65 读请求 PDU（与 FC03 同构）。 */
export function encodeReadBitsPdu(functionCode, address, quantity = 1) {
  return Uint8Array.from([
    functionCode,
    (address >> 8) & 0xff,
    address & 0xff,
    (quantity >> 8) & 0xff,
    quantity & 0xff,
  ]);
}

/** FC0F 写多线圈请求 PDU（位打包，LSB 在前）。 */
export function encodeWriteCoilsPdu(address, values) {
  const quantity = values.length;
  const byteCount = Math.ceil(quantity / 8);
  const pdu = new Uint8Array(6 + byteCount);
  pdu[0] = FUNCTION_WRITE_MULTIPLE_COILS;
  pdu[1] = (address >> 8) & 0xff;
  pdu[2] = address & 0xff;
  pdu[3] = (quantity >> 8) & 0xff;
  pdu[4] = quantity & 0xff;
  pdu[5] = byteCount & 0xff;
  for (let i = 0; i < quantity; i += 1) {
    if ((values[i] ?? 0) !== 0) {
      const index = 6 + (i >> 3);
      pdu[index] = (pdu[index] ?? 0) | (1 << (i & 7));
    }
  }
  return pdu;
}

/** 构造主站请求函数：发送请求并等待一条完整 MBAP 应答帧（按 TID + Length 识别），
 *  超时返回 null（用于 no-response / delayed 断言）。迟到/不匹配 tid 丢弃继续等。 */
export function createTcpMaster(socket) {
  let tid = 1;
  return (unitId, pdu, timeoutMs) =>
    new Promise((resolve) => {
      const currentTid = tid++;
      const buffer = [];
      let timer = null;
      let done = false;

      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.off("data", onData);
        resolve(result);
      };

      const onData = (chunk) => {
        for (const byte of chunk) buffer.push(byte);
        while (buffer.length >= 7) {
          const length = ((buffer[4] ?? 0) << 8) | (buffer[5] ?? 0);
          if (length < 1 || length > 254) {
            buffer.shift();
            continue;
          }
          const frameLength = 6 + length;
          if (buffer.length < frameLength) return;
          const frame = Uint8Array.from(buffer.splice(0, frameLength));
          const respTid = (((frame[0] ?? 0) << 8) | (frame[1] ?? 0)) & 0xffff;
          if (respTid !== currentTid) continue;
          finish(frame);
          return;
        }
      };

      socket.on("data", onData);
      timer = setTimeout(() => finish(null), timeoutMs);

      const mbap = Buffer.alloc(7);
      mbap.writeUInt16BE(currentTid, 0);
      mbap.writeUInt16BE(PROTOCOL_IDENTIFIER, 2);
      mbap.writeUInt16BE(1 + pdu.length, 4);
      mbap[6] = unitId;
      socket.write(Buffer.concat([mbap, Buffer.from(pdu)]));
    });
}

export function assertFrame(actual, expectedHex) {
  if (actual === null) {
    return { ok: false, detail: "无响应（超时）" };
  }
  const expected = Uint8Array.from(expectedHex.split(" ").map((s) => Number.parseInt(s, 16)));
  const pdu = actual.subarray(7);
  if (pdu.length !== expected.length || !pdu.every((b, i) => b === expected[i])) {
    return { ok: false, detail: `期望 ${toHex(expected)}，实际 ${toHex(pdu)}` };
  }
  return { ok: true, detail: toHex(pdu) };
}
