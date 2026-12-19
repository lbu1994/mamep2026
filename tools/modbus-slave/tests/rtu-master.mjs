import { SerialPort } from "serialport";
import {
  FUNCTION_READ_HOLDING,
  FUNCTION_WRITE_MULTIPLE,
  FUNCTION_WRITE_MULTIPLE_COILS,
  appendCrc,
  crc16Modbus,
  toHex,
} from "../src/modbus-core.mjs";

// ---------------------------------------------------------------------------
// --self-test 回环自测：同进程开主站（默认 COM4）+ 从站（配置端口），脚本化断言
// ---------------------------------------------------------------------------
export function openMaster(path, config) {
  return new Promise((resolve, reject) => {
    const port = new SerialPort({
      path,
      baudRate: config.baudRate,
      dataBits: config.dataBits,
      stopBits: config.stopBits,
      parity: config.parity,
      autoOpen: false,
    });
    port.open((err) => {
      if (err) {
        reject(new Error(`无法打开主站串口 ${path}: ${err.message}`));
      } else {
        resolve(port);
      }
    });
  });
}

/**
 * 构造主站请求函数：发送请求并等待一条完整应答帧（按 CRC 识别 5/7/8/11 字节帧），
 * 超时返回 null（用于 no-response 断言）。
 */
export function createMasterRequest(port) {
  return (bytes, timeoutMs) =>
    new Promise((resolve) => {
      const chunks = [];
      let timer = null;
      let done = false;

      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        port.off("data", onData);
        resolve(result);
      };

      const onData = (chunk) => {
        chunks.push(Buffer.from(chunk));
        const buf = Buffer.concat(chunks);
        // 遍历候选长度（异常 5 / 读响应 7 / 写回执 8 / 预留 11），
        // 以 CRC 校验唯一识别帧边界，避免漏检。
        for (let len = 5; len <= buf.length && len <= 264; len++) {
          const expectedCrc = crc16Modbus(buf, 0, len - 2);
          const actualCrc = (buf[len - 2] ?? 0) | ((buf[len - 1] ?? 0) << 8);
          if (actualCrc === expectedCrc) {
            finish(buf.subarray(0, len));
            return;
          }
        }
        // 意外数据（长度或 CRC 均不匹配）：返回已收到的全部字节。
        if (buf.length > 264) finish(buf);
      };

      port.on("data", onData);
      timer = setTimeout(() => finish(null), timeoutMs);
      port.write(Buffer.from(bytes));
    });
}

export function encodeReadRequest(slave, address, quantity = 1) {
  return appendCrc(
    Uint8Array.from([
      slave,
      FUNCTION_READ_HOLDING,
      (address >> 8) & 0xff,
      address & 0xff,
      (quantity >> 8) & 0xff,
      quantity & 0xff,
    ]),
  );
}

export function encodeWriteRequest(slave, address, value) {
  return appendCrc(
    Uint8Array.from([
      slave,
      FUNCTION_WRITE_MULTIPLE,
      (address >> 8) & 0xff,
      address & 0xff,
      0x00,
      0x01,
      0x02,
      (value >> 8) & 0xff,
      value & 0xff,
    ]),
  );
}

/** FC01/FC02/FC04/FC65 读请求（帧结构与 FC03 同构：slave + fc + addr + qty）。 */
export function encodeReadBitsRequest(slave, functionCode, address, quantity = 1) {
  return appendCrc(
    Uint8Array.from([
      slave,
      functionCode,
      (address >> 8) & 0xff,
      address & 0xff,
      (quantity >> 8) & 0xff,
      quantity & 0xff,
    ]),
  );
}

/** FC0F 写多线圈请求（位打包，LSB 在前）。 */
export function encodeWriteCoilsRequest(slave, address, values) {
  const quantity = values.length;
  const byteCount = Math.ceil(quantity / 8);
  const body = new Uint8Array(7 + byteCount);
  body[0] = slave;
  body[1] = FUNCTION_WRITE_MULTIPLE_COILS;
  body[2] = (address >> 8) & 0xff;
  body[3] = address & 0xff;
  body[4] = (quantity >> 8) & 0xff;
  body[5] = quantity & 0xff;
  body[6] = byteCount & 0xff;
  for (let i = 0; i < quantity; i += 1) {
    if ((values[i] ?? 0) !== 0) {
      const index = 7 + (i >> 3);
      body[index] = (body[index] ?? 0) | (1 << (i & 7));
    }
  }
  return appendCrc(body);
}

export function assertFrame(actual, expectedHex) {
  if (actual === null) {
    return { ok: false, detail: "无响应（超时）" };
  }
  // 期望值只写响应体（不含 CRC），此处自动追加 CRC16-Modbus。
  const expected = appendCrc(
    Uint8Array.from(expectedHex.split(" ").map((s) => Number.parseInt(s, 16))),
  );
  if (actual.length !== expected.length || !actual.every((b, i) => b === expected[i])) {
    return {
      ok: false,
      detail: `期望 ${toHex(expected)}，实际 ${toHex(actual)}`,
    };
  }
  return { ok: true, detail: toHex(actual) };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
