import { SerialPort, InterByteTimeoutParser } from "serialport";
import {
  EXCEPTION_NAMES,
  FUNCTION_READ_COILS,
  FUNCTION_READ_DISCRETE_INPUTS,
  FUNCTION_READ_HOLDING,
  FUNCTION_READ_INPUT_REGISTERS,
  FUNCTION_WRITE_MULTIPLE,
  FUNCTION_WRITE_MULTIPLE_COILS,
  TABLE_TYPE_COIL,
  TABLE_TYPE_DISCRETE_INPUT,
  TABLE_TYPE_INPUT_REGISTER,
  appendCrc,
  crc16Modbus,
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
} from "./rtu-requests.mjs";

// ---------------------------------------------------------------------------
// 从站
// ---------------------------------------------------------------------------
const TABLE_MAPS = {
  [TABLE_TYPE_COIL]: "coils",
  [TABLE_TYPE_DISCRETE_INPUT]: "inputs",
  [TABLE_TYPE_INPUT_REGISTER]: "inputRegisters",
};

export class ModbusRtuSlave {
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
    this.port = null;
    this.parser = null;
    /** 正在处理地址 0 广播写入：respond 不回帧。 */
    this.inBroadcast = false;
  }

  setRegister(address, value) {
    this.registers.set(address & 0xffff, value & 0xffff);
  }

  getRegister(address) {
    return this.registers.get(address & 0xffff) ?? 0;
  }

  /** 打开串口并挂接 RTU 组帧（InterByteTimeoutParser）。 */
  open() {
    return new Promise((resolve, reject) => {
      const { port, baudRate, dataBits, stopBits, parity } = this.config;
      this.port = new SerialPort({
        path: port,
        baudRate,
        dataBits,
        stopBits,
        parity,
        autoOpen: false,
      });
      // RTU 帧结束判定：3.5 字符静默间隔（1 字符按 11 位计），至少 20ms。
      // 下限取 20ms 以吸收 Node 事件循环/驱动分片抖动（如自测首请求曾被拆成
      // 5+3 字节且间隔 >10ms）。主站一帧一帧发送，帧间间隔 ≥ 25ms（self-test）/
      // ≥ 50ms（应用 Rx Delay），不会误把两帧合成一帧。
      const interval = Math.max(20, Math.ceil((3.5 * 11 * 1000) / baudRate));
      this.parser = this.port.pipe(new InterByteTimeoutParser({ interval, maxBufferSize: 256 }));
      this.parser.on("data", (chunk) => this.handleFrameChunk(chunk));
      this.port.on("error", (err) => {
        this.log.error(`串口错误: ${err.message}`);
      });
      this.port.on("close", () => {
        this.log.warn("串口已关闭");
      });
      this.port.on("open", () => {
        const parityLabel =
          { none: "N", even: "E", odd: "O", mark: "M", space: "S" }[parity] ?? "N";
        this.log.info(
          `从站已启动: ${port} @ ${baudRate} ${dataBits}${parityLabel}${stopBits}，从站地址 ${this.config.slaveAddress}`,
        );
        resolve();
      });
      this.port.open((err) => {
        if (err) {
          reject(new Error(`无法打开串口 ${port}: ${err.message}`));
        }
      });
    });
  }

  /** 帧入口：长度/CRC/从站地址校验后进入协议处理。 */
  handleFrameChunk(chunk) {
    if (this.log.frames) this.log.debug(`[RX] ${toHex(chunk)}`);
    if (chunk.length < 8) {
      this.log.debug(`忽略短帧（${chunk.length} 字节 < 8）`);
      return;
    }
    const bodyLength = chunk.length - 2;
    const expectedCrc = crc16Modbus(chunk, 0, bodyLength);
    const actualCrc = (chunk[bodyLength] ?? 0) | ((chunk[bodyLength + 1] ?? 0) << 8);
    if (actualCrc !== expectedCrc) {
      this.log.debug(`CRC 校验失败，静默丢弃: ${toHex(chunk)}`);
      return;
    }
    const slave = chunk[0] ?? 0;
    if (slave !== this.config.slaveAddress) {
      // 地址 0 广播：仅接受写入（FC10/FC0F），执行后不回帧；读取与其他广播忽略。
      const fc = chunk[1] ?? 0;
      if (slave === 0 && (fc === FUNCTION_WRITE_MULTIPLE || fc === FUNCTION_WRITE_MULTIPLE_COILS)) {
        this.inBroadcast = true;
        try {
          this.handleFrame(chunk);
        } finally {
          this.inBroadcast = false;
        }
        return;
      }
      this.log.debug(`从站地址不匹配（收到 ${slave}，期望 ${this.config.slaveAddress}），忽略`);
      return;
    }
    this.handleFrame(chunk);
  }

  /** 协议处理（镜像 MockTransport.handleFrame 的行为语义）。 */
  handleFrame(bytes) {
    const slave = bytes[0] ?? 0;
    const functionCode = bytes[1] ?? 0;
    const address = ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0);
    const rule = matchRule(this.config.rules, address);
    const addrHex = `0x${address.toString(16).toUpperCase().padStart(4, "0")}`;

    if (functionCode === FUNCTION_READ_HOLDING) {
      return readHoldingRegisters(this, { rule, addrHex, functionCode, address, bytes, slave });
    }
    if (functionCode === FUNCTION_WRITE_MULTIPLE) {
      return writeHoldingRegisters(this, { rule, addrHex, functionCode, address, bytes, slave });
    }
    // FC01/FC02 读位（线圈/离散输入）：按表类型规则读位。
    if (functionCode === FUNCTION_READ_COILS || functionCode === FUNCTION_READ_DISCRETE_INPUTS) {
      return readBits(this, { addrHex, functionCode, address, bytes, slave });
    }
    // FC04 读输入寄存器：按 input-register 表类型规则读。
    if (functionCode === FUNCTION_READ_INPUT_REGISTERS) {
      return readInputRegisters(this, { addrHex, functionCode, address, bytes, slave });
    }
    // FC0F 写多线圈：按 coil 表类型规则写（位打包）。
    if (functionCode === FUNCTION_WRITE_MULTIPLE_COILS) {
      return writeCoils(this, { addrHex, functionCode, address, bytes, slave });
    }
    return handleExtension(this, { rule, addrHex, functionCode, address, bytes, slave });
  }

  logException(functionCode, exceptionCode, addrHex) {
    const fcHex = `0x${functionCode.toString(16).toUpperCase().padStart(2, "0")}`;
    const name = EXCEPTION_NAMES[exceptionCode] ?? `未知(${exceptionCode})`;
    this.log.warn(
      `异常 ${fcHex} @ ${addrHex} → 0x${exceptionCode.toString(16).padStart(2, "0")}（${name}）`,
    );
  }

  /** 构造异常响应体（slave + fc|0x80 + exceptionCode；CRC 由 respond 追加，共 5 字节）。 */
  exceptionFrame(slave, functionCode, exceptionCode) {
    return Uint8Array.from([slave, functionCode | 0x80, exceptionCode]);
  }

  /** 追加 CRC 并按行为投递（normal 用 responseDelayMs；扩展延迟/拆段由 sendWithBehavior 处理）。 */
  respond(body, behavior = { kind: "normal" }) {
    if (this.inBroadcast) {
      this.log.info("广播写入（地址 0）：已执行，不回帧");
      return;
    }
    const frame = appendCrc(body);
    const logWrite = (chunk) => {
      if (this.log.frames) this.log.debug(`[TX] ${toHex(chunk)}`);
      this.port.write(Buffer.from(chunk), (err) => {
        if (err) this.log.error(`发送失败: ${err.message}`);
      });
    };
    sendWithBehavior(logWrite, frame, behavior, {
      baseDelayMs: this.config.responseDelayMs,
    });
  }

  close() {
    return new Promise((resolve) => {
      if (!this.port || !this.port.isOpen) {
        resolve();
        return;
      }
      this.port.close(() => resolve());
    });
  }
}
