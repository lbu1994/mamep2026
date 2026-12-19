import * as net from "node:net";
import {
  FUNCTION_READ_HOLDING,
  appendCrc,
  crc16Modbus,
  toHex,
} from "../../tools/modbus-slave/src/modbus-core.mjs";

// ---------------------------------------------------------------------------
// 进程辅助
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// --self-test：拉起 RTU + TCP 从站并断言均就绪（不启动 Vite）
// ---------------------------------------------------------------------------
function encodeReadRequest(slave, address) {
  return appendCrc(
    Uint8Array.from([
      slave,
      FUNCTION_READ_HOLDING,
      (address >> 8) & 0xff,
      address & 0xff,
      0x00,
      0x01,
    ]),
  );
}

async function openMaster(pathName, config) {
  const { SerialPort } = await import("serialport");
  return new Promise((resolve, reject) => {
    const port = new SerialPort({
      path: pathName,
      baudRate: config.baudRate,
      dataBits: config.dataBits,
      stopBits: config.stopBits,
      parity: config.parity,
      autoOpen: false,
    });
    port.open((err) => {
      if (err) {
        reject(new Error(`无法打开主站串口 ${pathName}: ${err.message}`));
      } else {
        resolve(port);
      }
    });
  });
}

/** 在 buffer 中按偏移定位一条合法 RTU 帧（从站地址 + 功能码 + 有效 CRC）。
 *  处理首帧残留字节/粘包；返回 { start, len, frame } 或 null。 */
function findRtuFrame(buf, slaveAddr) {
  for (let start = 0; start + 4 < buf.length; start++) {
    if (buf[start] !== slaveAddr) continue;
    for (let len = 5; len <= buf.length - start && len <= 264; len++) {
      const expectedCrc = crc16Modbus(buf, start, start + len - 2);
      const actualCrc = (buf[start + len - 2] ?? 0) | ((buf[start + len - 1] ?? 0) << 8);
      if (actualCrc === expectedCrc) {
        return { start, len, frame: buf.subarray(start, start + len) };
      }
    }
  }
  return null;
}

function rtuReadRegister(port, slaveAddr, address, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let timer = null;
    let done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      port.off("data", onData);
      if (err) reject(err);
      else resolve(value);
    };
    const tryParse = () => {
      const buf = Buffer.concat(chunks);
      const found = findRtuFrame(buf, slaveAddr);
      if (!found) {
        if (buf.length > 512) {
          finish(new Error(`RTU 响应超长/无法识别: ${toHex(buf)}`));
        }
        return;
      }
      const frame = found.frame;
      const fc = frame[1];
      if ((fc & 0x80) !== 0) {
        finish(
          new Error(`RTU 异常响应 0x${fc.toString(16)} code=0x${(frame[2] ?? 0).toString(16)}`),
        );
        return;
      }
      const byteCount = frame[2];
      if (byteCount >= 2) {
        finish(null, ((frame[3] ?? 0) << 8) | (frame[4] ?? 0));
      } else {
        finish(new Error(`RTU 响应字节数异常: ${byteCount}`));
      }
    };
    const onData = (chunk) => {
      chunks.push(Buffer.from(chunk));
      tryParse();
    };
    port.on("data", onData);
    timer = setTimeout(() => finish(new Error("RTU 读超时")), timeoutMs);
    port.write(Buffer.from(encodeReadRequest(slaveAddr, address)));
  });
}

function tcpReadRegister(host, port, unitId, address, timeoutMs = 1000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const tid = 0x2345;
    const buffer = [];
    let timer = null;
    let done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(value);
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
        if (respTid !== tid) continue;
        const fc = frame[7];
        if ((fc & 0x80) !== 0) {
          finish(
            new Error(`TCP 异常响应 0x${fc.toString(16)} code=0x${(frame[8] ?? 0).toString(16)}`),
          );
          return;
        }
        const byteCount = frame[8];
        if (byteCount >= 2) {
          finish(null, ((frame[9] ?? 0) << 8) | (frame[10] ?? 0));
        } else {
          finish(new Error(`TCP 响应字节数异常: ${byteCount}`));
        }
        return;
      }
    };
    socket.on("connect", () => {
      const pdu = Uint8Array.from([
        FUNCTION_READ_HOLDING,
        (address >> 8) & 0xff,
        address & 0xff,
        0x00,
        0x01,
      ]);
      const mbap = Buffer.alloc(7);
      mbap.writeUInt16BE(tid, 0);
      mbap.writeUInt16BE(1 + pdu.length, 4);
      mbap[6] = unitId;
      socket.write(Buffer.concat([mbap, Buffer.from(pdu)]));
    });
    socket.on("data", onData);
    socket.on("error", (err) => finish(err));
    timer = setTimeout(() => finish(new Error("TCP 读超时")), timeoutMs);
  });
}

export async function checkRtu({ masterPort, master, slaveAddr, expectedValue, add }) {
  // RTU 功能探测：经 rtu-com4-master.port（COM4）发 FC03 读 0x0000。
  // 重试至多 3 次，容忍首帧时序/残留字节造成的偶发误读。
  try {
    const masterPortObj = await openMaster(masterPort, master);
    await sleep(300);
    let rtuValue;
    let rtuError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        rtuValue = await rtuReadRegister(masterPortObj, slaveAddr, 0x0000);
        if (rtuValue === expectedValue) break;
        rtuError = new Error(
          `读到 0x${rtuValue.toString(16).toUpperCase()} ≠ 期望 0x${expectedValue.toString(16).toUpperCase()}`,
        );
      } catch (err) {
        rtuError = err;
      }
      await sleep(200);
    }
    masterPortObj.close();
    if (rtuValue === expectedValue) {
      add(`RTU FC03 读 0x0000（${masterPort}）→ 0x${rtuValue.toString(16).toUpperCase()}`, true);
    } else {
      add(`RTU FC03 读 0x0000（${masterPort}）`, false, rtuError?.message);
    }
  } catch (err) {
    add(`RTU FC03 读 0x0000（${masterPort}）`, false, err.message);
  }
}

export async function checkTcp({ tcp, expectedValue, add }) {
  // TCP 功能探测：经 tcp-local-slave 发 FC03 读 0x0000（重试至多 3 次）。
  try {
    let tcpValue;
    let tcpError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        tcpValue = await tcpReadRegister(tcp.host, tcp.port, tcp.unitId, 0x0000);
        if (tcpValue === expectedValue) break;
        tcpError = new Error(
          `读到 0x${tcpValue.toString(16).toUpperCase()} ≠ 期望 0x${expectedValue.toString(16).toUpperCase()}`,
        );
      } catch (err) {
        tcpError = err;
      }
      await sleep(200);
    }
    if (tcpValue === expectedValue) {
      add(
        `TCP FC03 读 0x0000（${tcp.host}:${tcp.port}）→ 0x${tcpValue.toString(16).toUpperCase()}`,
        true,
      );
    } else {
      add(`TCP FC03 读 0x0000（${tcp.host}:${tcp.port}）`, false, tcpError?.message);
    }
  } catch (err) {
    add(`TCP FC03 读 0x0000（${tcp.host}:${tcp.port}）`, false, err.message);
  }
}
