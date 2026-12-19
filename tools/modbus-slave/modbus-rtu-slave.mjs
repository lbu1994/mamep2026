#!/usr/bin/env node
/**
 * 独立 Modbus RTU 从站（模拟设备）——挂载到配置串口（默认 COM5）。
 *
 * 用途：在没有真实 Modbus 设备的开发环境，配合 com0com 虚拟串口对（COM4 ↔ COM5），
 * 让 Mamep2026 应用（连接 COM4）走真实串口完成 RTU 调试闭环。
 *
 * 行为与仓库 dev Mock 模拟设备完全一致（唯一权威：
 * packages/platform/platform-web/src/mock/mock-transport.ts 的 MockTransport +
 * packages/platform/platform-web/src/mock/mock-scenarios.ts 的 DEFAULT_MOCK_RULES）：
 * - FC03 读单个保持寄存器：正常响应 [slave, 0x03, 0x02, valueHi, valueLo] + CRC（共 7 字节）
 * - FC0x10 写单个保持寄存器：写入后回执 [slave, 0x10, addrHi, addrLo, 0x00, 0x01] + CRC（共 8 字节）
 * - 异常响应：[slave, fc|0x80, exceptionCode] + CRC（共 5 字节）
 * - 不支持的功能码：回异常 0x01（非法功能）
 * - 地址区间 → 读写行为规则（默认与 DEFAULT_MOCK_RULES 一致）；规则外回退正常行为
 * - 寄存器存储：Map<address, value>（可配置初始值，默认 0）；读返回当前值、写更新并回执
 * - 健壮性：CRC 校验失败静默丢弃；从站地址不匹配忽略（地址 0 广播：仅接受 FC10/FC0F 写入并不回帧）；
 *   RTU 分包缓冲（InterByteTimeoutParser 按 3.5 字符静默间隔组帧，不得假设一次收齐）；
 *   帧长度 < 8 字节直接忽略
 * - 响应延迟：config.responseDelayMs（默认 0），模拟设备处理延迟
 *
 * 串口库：使用仓库根 node_modules 已安装的 serialport@13（原生绑定已构建），本脚本不重装/不重建。
 * 说明：协议/规则/日志/CRC 复用共享模块 ./src/modbus-core.mjs（RTU / TCP 从站单一事实源；
 * protocol-modbus 包 exports 指向 TS 源，独立 .mjs 无法直接导入）；算法与常量以
 * packages/domain/protocol-modbus/src/crc16.ts、rtu-frame.ts 为唯一权威，修改须同步。
 * 扩展行为（配置文件规则可用，不在 DEFAULT_MOCK_RULES 内）：
 *   { "delayedResponse": ms } —— 按区间延迟响应（如 2500ms > 应用 1000ms 超时 × 重试总窗口
 *   2000ms → 迟到/丢弃路径；须落在重试总窗口外，RTU 无事务 ID 落在窗口内会被重试消费）
 *   { "splitResponse": { chunkSize, chunkDelayMs } } —— 响应拆段发送（半包/粘包组帧健壮性）
 *
 * 用法：
 *   node tools/modbus-slave/modbus-rtu-slave.mjs                        # 默认读取同目录 modbus-slave.config.json（不存在则用内建默认配置）
 *   node tools/modbus-slave/modbus-rtu-slave.mjs --config <path.json>   # 自定义配置文件
 *   node tools/modbus-slave/modbus-rtu-slave.mjs --self-test            # 回环自测（COM4 主 + COM5 从）
 *   node tools/modbus-slave/modbus-rtu-slave.mjs --self-test --master-port COM4
 *   node tools/modbus-slave/modbus-rtu-slave.mjs --help
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_RULES,
  LOG_LEVELS,
  createLogger,
  normalizeRules,
  parseRegisters,
} from "./src/modbus-core.mjs";
import { runSelfTest } from "./tests/rtu-self-test.mjs";
import { ModbusRtuSlave } from "./src/rtu-server.mjs";

// ---------------------------------------------------------------------------
// 配置：默认值 + 归一化（行为枚举与 Mock 的 MockOpBehavior 对齐）
// ---------------------------------------------------------------------------
// 默认地址区间规则（DEFAULT_RULES，7 区）与行为归一化/顺序匹配/寄存器解析均来自
// 共享模块 ./src/modbus-core.mjs（RTU / TCP 从站单一事实源，见其头注释）。
// 扩展行为（delayed-response / split-response）同在该模块，配置文件规则可引用。

const DEFAULT_CONFIG = {
  port: "COM5",
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: "none",
  slaveAddress: 1,
  responseDelayMs: 0,
  logLevel: "info",
  logFrames: true,
  registers: {},
  coils: {},
  inputs: {},
  inputRegisters: {},
  rules: DEFAULT_RULES,
};

// 默认配置文件：脚本同目录下的 modbus-slave.config.json。
// 未显式 --config 时自动加载；该文件不存在则回退内建默认配置。
const DEFAULT_CONFIG_PATH = join(import.meta.dirname, "modbus-slave.config.json");

function assertConfigNumber(value, fieldName, { min, max }) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new Error(`配置 ${fieldName} 必须是数字`);
  }
  if (min !== undefined && value < min) {
    throw new Error(`配置 ${fieldName} 不能小于 ${min}`);
  }
  if (max !== undefined && value > max) {
    throw new Error(`配置 ${fieldName} 不能大于 ${max}`);
  }
}

/** 加载并校验配置文件；未提供时返回默认配置。返回的 registers/coils/inputs/inputRegisters 为 Map。 */
function loadConfig(configPath) {
  const config = {
    ...DEFAULT_CONFIG,
    registers: {},
    coils: {},
    inputs: {},
    inputRegisters: {},
    rules: DEFAULT_RULES,
  };

  if (configPath) {
    if (!existsSync(configPath)) {
      throw new Error(`配置文件不存在: ${configPath}`);
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(configPath, "utf8"));
    } catch (err) {
      throw new Error(`配置文件解析失败: ${err.message}`);
    }
    Object.assign(config, raw);
  }

  if (typeof config.port !== "string" || config.port.length === 0) {
    throw new Error("配置 port 必须是非空字符串");
  }
  assertConfigNumber(config.baudRate, "baudRate", { min: 1 });
  assertConfigNumber(config.dataBits, "dataBits", { min: 5, max: 8 });
  assertConfigNumber(config.stopBits, "stopBits", { min: 1, max: 2 });
  if (!["none", "even", "odd", "mark", "space"].includes(config.parity)) {
    throw new Error(`配置 parity "${config.parity}" 无效（应为 none/even/odd/mark/space）`);
  }
  assertConfigNumber(config.slaveAddress, "slaveAddress", { min: 0, max: 255 });
  assertConfigNumber(config.responseDelayMs, "responseDelayMs", { min: 0 });
  if (!Object.prototype.hasOwnProperty.call(LOG_LEVELS, config.logLevel)) {
    throw new Error(`配置 logLevel "${config.logLevel}" 无效（应为 debug/info/warn/error）`);
  }

  config.registers = parseRegisters(config.registers);
  config.coils = parseRegisters(config.coils);
  config.inputs = parseRegisters(config.inputs);
  config.inputRegisters = parseRegisters(config.inputRegisters);
  config.rules = normalizeRules(config.rules);
  return config;
}

// ---------------------------------------------------------------------------
// CLI 与入口
// ---------------------------------------------------------------------------
function printHelp() {
  console.log(`用法:
  node tools/modbus-slave/modbus-rtu-slave.mjs [选项]

选项:
  --config <path>     配置文件（JSON）。缺省自动读取脚本同目录 modbus-slave.config.json，
                      该文件不存在时使用内建默认配置（COM5/9600/8N1/从站地址 1）。
  --self-test         回环自测：同进程开主站（默认 COM4）+ 从站，脚本化断言全部行为清单。
  --master-port <p>   --self-test 时主站串口（默认 COM4）。
  --help, -h          显示本帮助。

默认地址区间规则（与 dev Mock 一致）:
  0x0000–0x000f  正常区（读/写成功）        0x0100–0x010f  只读区（写回异常 0x02）
  0x0200–0x020f  只写区（读回异常 0x02）    0x0300–0x030f  不存在（读/写异常 0x02）
  0x0400–0x040f  非法值（写须 ≤ 0x7FFF，超限异常 0x03）
  0x0500–0x050f  不支持功能（读/写异常 0x01）  0x0600–0x060f  无响应（不回帧）
  0x0900–0x090f  写忽略区（读/写均回执成功，但写入不落盘——回读仍为旧值）
  基础表（靠 tableType 区分，地址空间与 0x0000–0x000f 重叠）:
    coil（FC01 读/FC0F 写正常）、discrete-input（FC02 只读，写异常 0x02）、
    input-register（FC04 只读，写异常 0x02）
  插件测试夹具可声明额外的保持寄存器读写功能码。
  规则外地址回退为正常行为。

扩展行为（配置文件规则可选，真实从站验证用，与 dev Mock 无关）:
  0x0700–0x070f  delayedResponse=1500（延迟响应 → 主站超时/迟到丢弃路径）
  0x0800–0x080f  splitResponse chunkSize=2（响应拆段发送 → 半包/粘包组帧健壮性）`);
}

function parseArgs(argv) {
  const args = {
    configPath: null,
    selfTest: false,
    masterPort: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--config") {
      args.configPath = argv[++i];
      if (args.configPath === undefined) throw new Error("--config 缺少文件路径");
    } else if (arg === "--self-test") {
      args.selfTest = true;
    } else if (arg === "--master-port") {
      args.masterPort = argv[++i];
      if (args.masterPort === undefined) throw new Error("--master-port 缺少端口名");
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    printHelp();
    process.exit(2);
  }

  if (args.help) {
    printHelp();
    process.exit(0);
  }

  if (args.selfTest) {
    runSelfTest(DEFAULT_CONFIG, args.masterPort ?? "COM4")
      .then((ok) => process.exit(ok ? 0 : 1))
      .catch((err) => {
        console.error(`[self-test] 失败: ${err.message}`);
        process.exit(1);
      });
    return;
  }

  let config;
  try {
    // 未显式 --config 时默认读取脚本同目录 modbus-slave.config.json；
    // 该默认文件不存在则回退内建默认配置（显式 --config 指定的文件缺失仍报错）。
    const configPath = args.configPath ?? DEFAULT_CONFIG_PATH;
    config = loadConfig(existsSync(configPath) ? configPath : null);
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }

  const logger = createLogger(config.logLevel, config.logFrames);
  const slave = new ModbusRtuSlave(config, logger);

  slave
    .open()
    .then(() => {
      if (config.registers.size > 0) {
        const dump = [...config.registers.entries()]
          .map(
            ([a, v]) =>
              `0x${a.toString(16).toUpperCase().padStart(4, "0")}=0x${v.toString(16).toUpperCase().padStart(4, "0")}`,
          )
          .join(", ");
        logger.info(`初始寄存器: ${dump}`);
      }
      logger.info("从站就绪，等待请求。Ctrl+C 退出。");
    })
    .catch((err) => {
      logger.error(err.message);
      process.exit(1);
    });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      logger.info("收到退出信号，关闭串口...");
      slave
        .close()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  }
}

main();
