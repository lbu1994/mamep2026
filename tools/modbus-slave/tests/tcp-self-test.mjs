import * as net from "node:net";
import {
  ASCII_STRING_REGION,
  holdingFixtures,
  DEFAULT_RULES,
  FUNCTION_READ_COILS,
  FUNCTION_READ_DISCRETE_INPUTS,
  FUNCTION_READ_INPUT_REGISTERS,
  asciiStringReadPduHex,
  asciiToRegisters,
  createLogger,
  toHex,
} from "../src/modbus-core.mjs";
import { ModbusTcpSlave } from "../src/tcp-server.mjs";
import {
  sleep,
  encodeReadPdu,
  encodeWritePdu,
  encodeReadBitsPdu,
  encodeWriteCoilsPdu,
  createTcpMaster,
  assertFrame,
} from "./tcp-master.mjs";

async function checkHoldingRegisters({ run }) {
  // ① FC03 读正常区（初始值 0）
  await run("FC03 读 0x0000 返回当前值 0", encodeReadPdu(0x0000), "03 02 00 00");
  // ② FC10 写后回执 + 重读验证值已更新
  await run("FC10 写 0x0001=0x1234 回执", encodeWritePdu(0x0001, 0x1234), "10 00 01 00 01");
  await run("FC03 重读 0x0001 值已更新为 0x1234", encodeReadPdu(0x0001), "03 02 12 34");
  // ③ 只读区：写回异常 0x02
  await run("写 0x0100（只读区）→ 异常 0x02", encodeWritePdu(0x0100, 1), "90 02");
  // ④ 只写区：读回异常 0x02
  await run("读 0x0200（只写区）→ 异常 0x02", encodeReadPdu(0x0200), "83 02");
  // ⑤ 寄存器不存在：读/写均异常 0x02
  await run("读 0x0300（不存在区）→ 异常 0x02", encodeReadPdu(0x0300), "83 02");
  await run("写 0x0300（不存在区）→ 异常 0x02", encodeWritePdu(0x0300, 1), "90 02");
  // ⑥ 非法数据值：超限异常 0x03、合法成功
  await run("写 0x0400=0x8000（超 0x7FFF）→ 异常 0x03", encodeWritePdu(0x0400, 0x8000), "90 03");
  await run("写 0x0400=0x1234（合法）→ 回执", encodeWritePdu(0x0400, 0x1234), "10 04 00 00 01");
  await run("读 0x0400（非法值区）→ 正常返回当前值", encodeReadPdu(0x0400), "03 02 12 34");
  // ⑦ 写忽略区：写入回执成功但不落盘（读回仍为旧值 0）
  await run(
    "写 0x0900=0x1234（写忽略区）→ 回执成功",
    encodeWritePdu(0x0900, 0x1234),
    "10 09 00 00 01",
  );
  await run(
    "读 0x0900（写忽略区）→ 仍为旧值 0（写入未落盘）",
    encodeReadPdu(0x0900),
    "03 02 00 00",
  );
  // ⑧ 不支持功能：读/写均异常 0x01
  await run("读 0x0500（不支持功能区）→ 异常 0x01", encodeReadPdu(0x0500), "83 01");
  await run("写 0x0500（不支持功能区）→ 异常 0x01", encodeWritePdu(0x0500, 1), "90 01");
  // ⑨ 未知功能码 0x06 → 异常 0x01
  await run(
    "未知功能码 0x06 → 异常 0x01",
    Uint8Array.from([0x06, 0x00, 0x00, 0x00, 0x01]),
    "86 01",
  );
}

async function checkInvalidFramesAndTimeouts({ run, runNoResponse }) {
  // ⑨ no-response 区间 → 无响应（验证超时/重试路径）
  await runNoResponse("读 0x0600（no-response 区）→ 无响应", encodeReadPdu(0x0600));
  await runNoResponse("写 0x0600（no-response 区）→ 无响应", encodeWritePdu(0x0600, 1));
  // ⑩ unitId 不匹配 → 忽略无响应
  await runNoResponse("unitId 不匹配（unit=2）→ 忽略无响应", encodeReadPdu(0x0001), 2);
  // ⑪ 扩展：split-response 拆段发送 → 主站仍正确组帧
  await run("读 0x0800（分片区）→ 拆段后仍返回当前值", encodeReadPdu(0x0800), "03 02 00 00");
  // ⑫ 扩展：delayed-response（1500ms > 短超时 400ms）→ 无响应（迟到路径）
  await runNoResponse("读 0x0700（延迟区）→ 短超时内无响应", encodeReadPdu(0x0700));
  // ⑬ 边界：规则外地址 0xFFFF 回退正常行为
  await run("读 0xFFFF（规则外）→ 回退正常返回 0", encodeReadPdu(0xffff), "03 02 00 00");
  await run("写 0xFFFF=0x1234（规则外）→ 回执", encodeWritePdu(0xffff, 0x1234), "10 FF FF 00 01");
  await run("重读 0xFFFF → 0x1234", encodeReadPdu(0xffff), "03 02 12 34");
}

async function checkTablesAndFixtures({ run, stringRegisters }) {
  // ⑭ FC01 读线圈 0x0000（预置 coil0=1）→ 位打包字节 bit0=1
  await run("FC01 读线圈 0x0000 → 1", encodeReadBitsPdu(FUNCTION_READ_COILS, 0x0000), "01 01 01");
  // ⑮ FC0F 写线圈 0x0000=0 → 回执；FC01 重读回 0
  await run("FC0F 写线圈 0x0000=0 → 回执", encodeWriteCoilsPdu(0x0000, [0]), "0F 00 00 00 01");
  await run("FC01 重读线圈 0x0000 → 0", encodeReadBitsPdu(FUNCTION_READ_COILS, 0x0000), "01 01 00");
  // ⑯ FC02 读离散输入 0x0001（预置 input1=1）→ 位打包字节 bit0=1
  await run(
    "FC02 读离散输入 0x0001 → 1",
    encodeReadBitsPdu(FUNCTION_READ_DISCRETE_INPUTS, 0x0001),
    "02 01 01",
  );
  // ⑰ FC04 读输入寄存器 0x0002（预置 inputReg2=0x1234）→ 0x1234
  await run(
    "FC04 读输入寄存器 0x0002 → 0x1234",
    encodeReadBitsPdu(FUNCTION_READ_INPUT_REGISTERS, 0x0002),
    "04 02 12 34",
  );
  for (const fixture of holdingFixtures) {
    for (const test of fixture.cases) {
      const pdu = Buffer.from(test.request, "hex");
      await run(test.name, pdu, test.response);
    }
  }
  // ⑳ ASCII 字符串区（0x0010–0x001F，16 寄存器 = 32 字符）：一次连续读回正常 ASCII 字符串
  //    该区间未命中任何规则 → 回退正常行为（无需新增规则）。
  await run(
    `FC03 读 0x0010 连续 ${ASCII_STRING_REGION.registerCount} 寄存器 → ASCII 字符串 "${ASCII_STRING_REGION.text}"`,
    encodeReadPdu(ASCII_STRING_REGION.start, ASCII_STRING_REGION.registerCount),
    asciiStringReadPduHex(),
  );
  // ㉑ ASCII 字符串区部分读（前 4 个寄存器 = 前 8 字符）
  await run(
    "FC03 读 0x0010 前 4 寄存器 → 返回前 8 字符",
    encodeReadPdu(ASCII_STRING_REGION.start, 4),
    asciiStringReadPduHex(stringRegisters.slice(0, 4)),
  );
}

export async function runSelfTest(defaultConfig) {
  // 自测使用内建默认配置 + 临时端口，保证断言确定性。
  // 规则 = 默认 7 区 + 扩展 2 区（延迟/分片，见配置说明）；
  // 保持寄存器预置 ASCII 字符串区（0x0010–0x001F，16 寄存器 = 32 字符）供字符串断言。
  const SELF_TEST_RULES = [
    // 扩展规则（延迟/分片）置于 DEFAULT_RULES 之前：分片区 0x0800 与 DEFAULT_RULES
    // 的 must-multi 区（0x0800）地址重叠，须让 split 规则优先命中，否则 mustMulti 抢先。
    {
      start: 0x0700,
      end: 0x070f,
      read: { kind: "delayed-response", delayMs: 1500 },
      write: { kind: "delayed-response", delayMs: 1500 },
    },
    {
      start: 0x0800,
      end: 0x080f,
      read: { kind: "split-response", chunkSize: 2, chunkDelayMs: 5 },
      write: { kind: "split-response", chunkSize: 2, chunkDelayMs: 5 },
    },
    ...DEFAULT_RULES,
  ];
  // ASCII 字符串区种子（0x0010 起 16 个寄存器 = 32 字符）。
  const stringRegisters = asciiToRegisters(ASCII_STRING_REGION.text);
  const registers = new Map();
  stringRegisters.forEach((value, index) => {
    registers.set(ASCII_STRING_REGION.start + index, value);
  });
  const config = {
    ...defaultConfig,
    host: "127.0.0.1",
    port: 0,
    unitId: 1,
    responseDelayMs: 0,
    registers,
    coils: new Map([[0x0000, 1]]),
    inputs: new Map([[0x0001, 1]]),
    inputRegisters: new Map([[0x0002, 0x1234]]),
    rules: SELF_TEST_RULES,
  };
  const verbose = process.env.MAMEP_SELFTEST_DEBUG === "1";
  const slave = new ModbusTcpSlave(config, createLogger(verbose ? "debug" : "warn", verbose));
  console.log("[self-test] 启动 TCP 从站（临时端口）...");
  await slave.start();
  const port = slave.port();
  const master = net.createConnection({ host: "127.0.0.1", port });
  await new Promise((resolve, reject) => {
    master.once("connect", resolve);
    master.once("error", reject);
  });
  await sleep(50);
  const request = createTcpMaster(master);
  const unit = config.unitId;
  const TIMEOUT_MS = 400;
  const results = [];

  const run = async (name, pdu, expectedHex) => {
    const resp = await request(unit, pdu, TIMEOUT_MS);
    const r = assertFrame(resp, expectedHex);
    results.push({ name, ok: r.ok });
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${name}${r.detail ? `  (${r.detail})` : ""}`);
    await sleep(10);
  };

  const runNoResponse = async (name, pdu, sendUnitId = unit) => {
    const resp = await request(sendUnitId, pdu, TIMEOUT_MS);
    const ok = resp === null;
    results.push({ name, ok });
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${name}  (${ok ? "无响应，符合预期" : `意外收到 ${toHex(resp.subarray(7))}`})`,
    );
    await sleep(10);
  };

  await checkHoldingRegisters({ run });
  await checkInvalidFramesAndTimeouts({ run, runNoResponse });
  await checkTablesAndFixtures({ run, stringRegisters });

  master.destroy();
  await slave.close();

  const failed = results.filter((r) => !r.ok).length;
  console.log(
    `\n[self-test] ${results.length - failed}/${results.length} 通过${failed ? `，${failed} 项失败` : ""}`,
  );
  return failed === 0;
}
