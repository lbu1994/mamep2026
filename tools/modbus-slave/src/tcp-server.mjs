import * as net from "node:net";
import {
  EXCEPTION_NAMES,
  FUNCTION_READ_COILS,
  FUNCTION_READ_DISCRETE_INPUTS,
  FUNCTION_READ_HOLDING,
  FUNCTION_READ_INPUT_REGISTERS,
  FUNCTION_WRITE_MULTIPLE,
  FUNCTION_WRITE_MULTIPLE_COILS,
  matchRule,
  sendWithBehavior,
  toHex,
} from "./modbus-core.mjs";
import {
  readHoldingRegisters,
  writeHoldingRegisters,
  readBits,
  readInputRegisters,
  writeCoils,
  handleExtension,
} from "./tcp-requests.mjs";

// ---------------------------------------------------------------------------
// MBAP 常量
// ---------------------------------------------------------------------------
export const PROTOCOL_IDENTIFIER = 0x0000;

// ---------------------------------------------------------------------------
// TCP 从站
// ---------------------------------------------------------------------------
export class ModbusTcpSlave {
  constructor(config, logger) {
    this.config = config;
    this.log = logger;
    this.registers = new Map();
    for (const [address, value] of config.registers) {
      this.registers.set(address & 0xffff, value & 0xffff);
    }
    this.coils = new Map();
    for (const [address, value] of config.coils) {
      this.coils.set(address & 0xffff, value & 0xffff);
    }
    this.inputs = new Map();
    for (const [address, value] of config.inputs) {
      this.inputs.set(address & 0xffff, value & 0xffff);
    }
    this.inputRegisters = new Map();
    for (const [address, value] of config.inputRegisters) {
      this.inputRegisters.set(address & 0xffff, value & 0xffff);
    }
    this.server = null;
    this.sockets = new Set();
  }

  setRegister(address, value) {
    this.registers.set(address & 0xffff, value & 0xffff);
  }

  getRegister(address) {
    return this.registers.get(address & 0xffff) ?? 0;
  }

  /** 监听端口；resolve 后可用 port() 读取实际端口（自测用 0 随机端口）。 */
  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => this.handleSocket(socket));
      this.server.once("error", reject);
      this.server.listen(this.config.port, this.config.host, () => resolve());
    });
  }

  /** 实际绑定端口（server.address().port；未启动返回 null）。 */
  port() {
    if (!this.server) return null;
    const address = this.server.address();
    return typeof address === "object" && address !== null ? address.port : null;
  }

  handleSocket(socket) {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.on("error", () => {
      // 客户端断开：忽略。
    });
    const buffer = [];
    socket.on("data", (chunk) => {
      for (const byte of chunk) buffer.push(byte);
      while (true) {
        if (buffer.length < 7) return;
        const length = ((buffer[4] ?? 0) << 8) | (buffer[5] ?? 0);
        if (length < 1 || length > 254) {
          this.log.debug(`Length 非法（${length}），丢首字节重同步`);
          buffer.shift();
          continue;
        }
        const frameLength = 6 + length;
        if (buffer.length < frameLength) return;
        const frame = Uint8Array.from(buffer.splice(0, frameLength));
        this.handleFrame(socket, frame);
      }
    });
  }

  /** 构造 MBAP 帧（tid/proto=0/length/unit + pdu），无 CRC。 */
  buildMbapFrame(tid, unitId, pdu) {
    const length = 1 + pdu.length;
    const frame = Buffer.alloc(6 + length);
    frame.writeUInt16BE(tid & 0xffff, 0);
    frame.writeUInt16BE(PROTOCOL_IDENTIFIER, 2);
    frame.writeUInt16BE(length, 4);
    frame[6] = unitId;
    Buffer.from(pdu).copy(frame, 7);
    return frame;
  }

  /** 协议处理（镜像 MockTransport.handleFrame 的行为语义 + 共享规则）。 */
  handleFrame(socket, frame) {
    if (this.log.frames) this.log.debug(`[RX] ${toHex(frame)}`);
    const tid = (((frame[0] ?? 0) << 8) | (frame[1] ?? 0)) & 0xffff;
    const protocolId = ((frame[2] ?? 0) << 8) | (frame[3] ?? 0);
    if (protocolId !== PROTOCOL_IDENTIFIER) {
      this.log.debug(`协议标识不匹配（收到 0x${protocolId.toString(16)}），忽略`);
      return;
    }
    const unitId = frame[6] ?? 0;
    if (unitId !== this.config.unitId) {
      this.log.debug(`unitId 不匹配（收到 ${unitId}，期望 ${this.config.unitId}），忽略`);
      return;
    }
    const functionCode = frame[7] ?? 0;
    const pdu = frame.subarray(7);
    const address = ((pdu[1] ?? 0) << 8) | (pdu[2] ?? 0);
    const rule = matchRule(this.config.rules, address);
    const addrHex = `0x${address.toString(16).toUpperCase().padStart(4, "0")}`;

    if (functionCode === FUNCTION_READ_HOLDING) {
      return readHoldingRegisters(this, {
        socket,
        tid,
        pdu,
        rule,
        addrHex,
        unitId,
        functionCode,
        address,
      });
    }
    if (functionCode === FUNCTION_WRITE_MULTIPLE) {
      return writeHoldingRegisters(this, {
        socket,
        tid,
        pdu,
        rule,
        addrHex,
        unitId,
        functionCode,
        address,
      });
    }
    // FC01/FC02 读位（线圈/离散输入）：按表类型规则读位。
    if (functionCode === FUNCTION_READ_COILS || functionCode === FUNCTION_READ_DISCRETE_INPUTS) {
      return readBits(this, { socket, tid, pdu, addrHex, unitId, functionCode, address });
    }
    // FC04 读输入寄存器：按 input-register 表类型规则读。
    if (functionCode === FUNCTION_READ_INPUT_REGISTERS) {
      return readInputRegisters(this, { socket, tid, pdu, addrHex, unitId, functionCode, address });
    }
    // FC0F 写多线圈：按 coil 表类型规则写（位打包）。
    if (functionCode === FUNCTION_WRITE_MULTIPLE_COILS) {
      return writeCoils(this, { socket, tid, pdu, addrHex, unitId, functionCode, address });
    }
    return handleExtension(this, {
      socket,
      tid,
      pdu,
      rule,
      addrHex,
      unitId,
      functionCode,
      address,
    });
  }

  logException(functionCode, exceptionCode, addrHex) {
    const fcHex = `0x${functionCode.toString(16).toUpperCase().padStart(2, "0")}`;
    const name = EXCEPTION_NAMES[exceptionCode] ?? `未知(${exceptionCode})`;
    this.log.warn(
      `异常 ${fcHex} @ ${addrHex} → 0x${exceptionCode.toString(16).padStart(2, "0")}（${name}）`,
    );
  }

  /** 按行为投递 MBAP 响应（normal 用 responseDelayMs；扩展延迟/拆段由 sendWithBehavior 处理）。 */
  respond(socket, tid, unitId, pdu, behavior = { kind: "normal" }) {
    const frame = this.buildMbapFrame(tid, unitId, pdu);
    const logWrite = (chunk) => {
      if (this.log.frames) this.log.debug(`[TX] ${toHex(chunk)}`);
      socket.write(Buffer.from(chunk));
    };
    sendWithBehavior(logWrite, frame, behavior, {
      baseDelayMs: this.config.responseDelayMs,
    });
  }

  close() {
    return new Promise((resolve) => {
      if (!this.server) {
        resolve();
        return;
      }
      for (const socket of this.sockets) {
        try {
          socket.destroy();
        } catch {
          // 已关闭。
        }
      }
      this.sockets.clear();
      this.server.close(() => resolve());
    });
  }
}
