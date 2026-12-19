#!/usr/bin/env node
/**
 * 独立 Modbus TCP 从站（模拟设备）——监听本地回环 TCP 端口（默认 127.0.0.1:1502）。
 *
 * 用途：在没有真实 Modbus TCP 设备的开发环境，配合本地回环真实 net 端口，让
 * Mamep2026 桌面端（Electron / VSCode）走真实 TCP 协议栈完成调试闭环。
 *
 * 行为与仓库 dev Mock 模拟设备完全一致（唯一权威：tools/modbus-slave/src/modbus-core.mjs 的 DEFAULT_RULES + packages/platform/platform-web/src/mock/mock-scenarios.ts
 * 的 DEFAULT_MOCK_RULES）：
 * - MBAP 分帧：按 Length 组帧（半包/粘包缓冲），Transaction ID 原样回显；
 * - FC03 读单个保持寄存器、FC0x10 写单个保持寄存器、异常响应、不支持功能码、
 *   地址区间规则（与 RTU 从站共用同一套规则，含扩展 delayed-response / split-response）；
 * - 健壮性：协议标识不匹配丢弃、unitId 不匹配忽略、Length 非法重同步。
 *
 * 默认 host/port/unitId 来自 config/connections.json 的 tcp-local-slave（唯一事实源，
 * ）；registers/rules 来自本脚本同目录 modbus-tcp-slave.config.json（不存在则
 * 用内建默认配置）。可用 --config / --host / --port 覆盖。
 *
 * 用法：
 *   node tools/modbus-slave/modbus-tcp-slave.mjs # 默认读取 config/connections.json + 同目录 config
 *   node tools/modbus-slave/modbus-tcp-slave.mjs --config <path.json> # 自定义配置文件
 *   node tools/modbus-slave/modbus-tcp-slave.mjs --self-test # 回环自测（临时端口，无需预先起服务）
 *   node tools/modbus-slave/modbus-tcp-slave.mjs --help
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
import { runSelfTest } from "./tests/tcp-self-test.mjs";
import { ModbusTcpSlave } from "./src/tcp-server.mjs";

// 仓库根（本文件位于 tools/modbus-slave/，上跳两级）。
const REPO_ROOT = join(import.meta.dirname, "..", "..");

// 默认配置文件：脚本同目录下的 modbus-tcp-slave.config.json。
const DEFAULT_CONFIG_PATH = join(import.meta.dirname, "modbus-tcp-slave.config.json");

const DEFAULT_CONFIG = {
  host: "127.0.0.1",
  port: 1502,
  unitId: 1,
  responseDelayMs: 0,
  logLevel: "info",
  logFrames: true,
  registers: {},
  coils: {},
  inputs: {},
  inputRegisters: {},
  rules: DEFAULT_RULES,
};

/**
 * 从 config/connections.json 读取 tcp-local-slave（唯一事实源）作为默认 host/port/unitId。
 * 读取失败回退内建默认（127.0.0.1:1502 / unitId 1）。
 */
function loadDefaultTcpTarget() {
  try {
    const raw = JSON.parse(readFileSync(join(REPO_ROOT, "config", "connections.json"), "utf8"));
    const conn =
      (raw.connections ?? []).find((c) => c.id === "tcp-local-slave") ??
      (raw.connections ?? []).find((c) => c.protocol === "tcp");
    if (conn && typeof conn.host === "string" && typeof conn.port === "number") {
      return {
        host: conn.host,
        port: conn.port,
        unitId: typeof conn.unitId === "number" ? conn.unitId : 1,
      };
    }
  } catch {
    // 读取失败使用内建默认。
  }
  return { host: "127.0.0.1", port: 1502, unitId: 1 };
}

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

/** 加载并校验配置；未提供 --config 时读取同目录 config（不存在则内建默认）。返回的 registers/coils/inputs/inputRegisters 为 Map。 */
function loadConfig(configPath) {
  const target = loadDefaultTcpTarget();
  const config = {
    ...DEFAULT_CONFIG,
    host: target.host,
    port: target.port,
    unitId: target.unitId,
    registers: {},
    coils: {},
    inputs: {},
    inputRegisters: {},
    rules: DEFAULT_RULES,
  };

  const effectivePath =
    configPath ?? (existsSync(DEFAULT_CONFIG_PATH) ? DEFAULT_CONFIG_PATH : null);
  if (effectivePath) {
    if (!existsSync(effectivePath)) {
      throw new Error(`配置文件不存在: ${effectivePath}`);
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(effectivePath, "utf8"));
    } catch (err) {
      throw new Error(`配置文件解析失败: ${err.message}`);
    }
    Object.assign(config, raw);
  }

  if (typeof config.host !== "string" || config.host.length === 0) {
    throw new Error("配置 host 必须是非空字符串");
  }
  assertConfigNumber(config.port, "port", { min: 1, max: 65535 });
  assertConfigNumber(config.unitId, "unitId", { min: 0, max: 255 });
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
  node tools/modbus-slave/modbus-tcp-slave.mjs [选项]

选项:
  --config <path>     配置文件（JSON）。缺省自动读取脚本同目录 modbus-tcp-slave.config.json
                      （不存在则用内建默认）；host/port/unitId 缺省取 config/connections.json
                      的 tcp-local-slave。
  --host <h>          监听地址（默认 127.0.0.1）。
  --port <n>          监听端口（默认 1502）。
  --self-test         回环自测：同进程开主站（临时端口）+ 从站，脚本化断言全部行为清单。
  --help, -h          显示本帮助。

默认地址区间规则（与 RTU 从站 / dev Mock 一致）:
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
    host: null,
    port: null,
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
    } else if (arg === "--host") {
      args.host = argv[++i];
      if (args.host === undefined) throw new Error("--host 缺少地址");
    } else if (arg === "--port") {
      args.port = Number.parseInt(argv[++i], 10);
      if (Number.isNaN(args.port)) throw new Error("--port 缺少端口号");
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
    runSelfTest(DEFAULT_CONFIG)
      .then((ok) => process.exit(ok ? 0 : 1))
      .catch((err) => {
        console.error(`[self-test] 失败: ${err.message}`);
        process.exit(1);
      });
    return;
  }

  let config;
  try {
    config = loadConfig(args.configPath);
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
  if (args.host !== null) config.host = args.host;
  if (args.port !== null) config.port = args.port;

  const logger = createLogger(config.logLevel, config.logFrames);
  const slave = new ModbusTcpSlave(config, logger);

  slave
    .start()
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
      logger.info(
        `从站已启动: ${config.host}:${config.port}，unitId ${config.unitId}。Ctrl+C 退出。`,
      );
    })
    .catch((err) => {
      logger.error(err.message);
      process.exit(1);
    });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      logger.info("收到退出信号，关闭服务...");
      slave
        .close()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  }
}

main();
