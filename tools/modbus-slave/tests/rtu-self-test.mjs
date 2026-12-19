import {
  ASCII_STRING_REGION,
  holdingFixtures,
  DEFAULT_RULES,
  FUNCTION_READ_COILS,
  FUNCTION_READ_DISCRETE_INPUTS,
  FUNCTION_READ_INPUT_REGISTERS,
  appendCrc,
  asciiStringReadPduHex,
  asciiToRegisters,
  createLogger,
  toHex,
} from "../src/modbus-core.mjs";
import { ModbusRtuSlave } from "../src/rtu-server.mjs";
import {
  openMaster,
  createMasterRequest,
  encodeReadRequest,
  encodeWriteRequest,
  encodeReadBitsRequest,
  encodeWriteCoilsRequest,
  assertFrame,
  sleep,
} from "./rtu-master.mjs";

async function checkHoldingRegisters({ run, slaveAddr }) {
  // ① FC03 读正常区（初始值 0）
  await run("FC03 读 0x0000 返回当前值 0", encodeReadRequest(slaveAddr, 0x0000), "01 03 02 00 00");
  // ② FC10 写后回执 + 重读验证值已更新
  await run(
    "FC10 写 0x0001=0x1234 回执",
    encodeWriteRequest(slaveAddr, 0x0001, 0x1234),
    "01 10 00 01 00 01",
  );
  await run(
    "FC03 重读 0x0001 值已更新为 0x1234",
    encodeReadRequest(slaveAddr, 0x0001),
    "01 03 02 12 34",
  );
  // ③ 只读区：写回异常 0x02
  await run("写 0x0100（只读区）→ 异常 0x02", encodeWriteRequest(slaveAddr, 0x0100, 1), "01 90 02");
  // ④ 只写区：读回异常 0x02
  await run("读 0x0200（只写区）→ 异常 0x02", encodeReadRequest(slaveAddr, 0x0200), "01 83 02");
  // ⑤ 寄存器不存在：读/写均异常 0x02
  await run("读 0x0300（不存在区）→ 异常 0x02", encodeReadRequest(slaveAddr, 0x0300), "01 83 02");
  await run(
    "写 0x0300（不存在区）→ 异常 0x02",
    encodeWriteRequest(slaveAddr, 0x0300, 1),
    "01 90 02",
  );
  // ⑥ 非法数据值：超限异常 0x03、合法成功
  await run(
    "写 0x0400=0x8000（超 0x7FFF）→ 异常 0x03",
    encodeWriteRequest(slaveAddr, 0x0400, 0x8000),
    "01 90 03",
  );
  await run(
    "写 0x0400=0x1234（合法）→ 回执",
    encodeWriteRequest(slaveAddr, 0x0400, 0x1234),
    "01 10 04 00 00 01",
  );
  await run(
    "读 0x0400（非法值区）→ 正常返回当前值",
    encodeReadRequest(slaveAddr, 0x0400),
    "01 03 02 12 34",
  );
  // ⑦ 写忽略区：写入回执成功但不落盘（读回仍为旧值 0）
  await run(
    "写 0x0900=0x1234（写忽略区）→ 回执成功",
    encodeWriteRequest(slaveAddr, 0x0900, 0x1234),
    "01 10 09 00 00 01",
  );
  await run(
    "读 0x0900（写忽略区）→ 仍为旧值 0（写入未落盘）",
    encodeReadRequest(slaveAddr, 0x0900),
    "01 03 02 00 00",
  );
  // ⑧ 不支持功能：读/写均异常 0x01
  await run(
    "读 0x0500（不支持功能区）→ 异常 0x01",
    encodeReadRequest(slaveAddr, 0x0500),
    "01 83 01",
  );
  await run(
    "写 0x0500（不支持功能区）→ 异常 0x01",
    encodeWriteRequest(slaveAddr, 0x0500, 1),
    "01 90 01",
  );
  // ⑨ 未知功能码 0x06 → 异常 0x01
  await run(
    "未知功能码 0x06 → 异常 0x01",
    appendCrc(Uint8Array.from([slaveAddr, 0x06, 0x00, 0x00, 0x00, 0x01])),
    "01 86 01",
  );
}

async function checkInvalidFramesAndTimeouts({ runNoResponse, slaveAddr }) {
  // ⑨ 短帧（< 8 字节）→ 忽略无响应
  await runNoResponse("短帧 4 字节 → 忽略无响应", Uint8Array.from([slaveAddr, 0x03, 0x00, 0x00]));
  // ⑩ 坏 CRC → 静默丢弃
  const badCrcFrame = encodeReadRequest(slaveAddr, 0x0001);
  badCrcFrame[badCrcFrame.length - 1] ^= 0xff;
  await runNoResponse("坏 CRC 帧 → 静默丢弃无响应", badCrcFrame);
  // ⑪ 从站地址不匹配 → 忽略
  await runNoResponse("从站地址不匹配（slave=2）→ 忽略无响应", encodeReadRequest(0x02, 0x0001));
  // ⑫ no-response 区间 → 无响应（验证超时/重试路径）
  await runNoResponse("读 0x0600（no-response 区）→ 无响应", encodeReadRequest(slaveAddr, 0x0600));
  await runNoResponse(
    "写 0x0600（no-response 区）→ 无响应",
    encodeWriteRequest(slaveAddr, 0x0600, 1),
  );
}

async function checkTablesAndFixtures({ run, slaveAddr, stringRegisters }) {
  // ⑬ FC01 读线圈 0x0000（预置 coil0=1）→ 位打包 0x01
  await run(
    "FC01 读线圈 0x0000 → 1",
    encodeReadBitsRequest(slaveAddr, FUNCTION_READ_COILS, 0x0000),
    "01 01 01 01",
  );
  // ⑭ FC0F 写线圈 0x0000=0 → 回执；FC01 重读回 0
  await run(
    "FC0F 写线圈 0x0000=0 → 回执",
    encodeWriteCoilsRequest(slaveAddr, 0x0000, [0]),
    "01 0F 00 00 00 01",
  );
  await run(
    "FC01 重读线圈 0x0000 → 0",
    encodeReadBitsRequest(slaveAddr, FUNCTION_READ_COILS, 0x0000),
    "01 01 01 00",
  );
  // ⑮ FC02 读离散输入 0x0001（预置 input1=1）→ 位打包字节 bit0=1
  await run(
    "FC02 读离散输入 0x0001 → 1",
    encodeReadBitsRequest(slaveAddr, FUNCTION_READ_DISCRETE_INPUTS, 0x0001),
    "01 02 01 01",
  );
  // ⑯ FC04 读输入寄存器 0x0002（预置 inputReg2=0x1234）→ 0x1234
  await run(
    "FC04 读输入寄存器 0x0002 → 0x1234",
    encodeReadBitsRequest(slaveAddr, FUNCTION_READ_INPUT_REGISTERS, 0x0002),
    "01 04 02 12 34",
  );
  for (const fixture of holdingFixtures) {
    for (const test of fixture.cases) {
      const pdu = Buffer.from(test.request, "hex");
      await run(test.name, appendCrc(Uint8Array.from([slaveAddr, ...pdu])), "01 " + test.response);
    }
  }
  // ⑲ ASCII 字符串区（0x0010–0x001F，16 寄存器 = 32 字符）：一次连续读回正常 ASCII 字符串
  //    该区间未命中任何规则 → 回退正常行为（无需新增规则）。
  await run(
    `FC03 读 0x0010 连续 ${ASCII_STRING_REGION.registerCount} 寄存器 → ASCII 字符串 "${ASCII_STRING_REGION.text}"`,
    encodeReadRequest(slaveAddr, ASCII_STRING_REGION.start, ASCII_STRING_REGION.registerCount),
    `01 ${asciiStringReadPduHex()}`,
  );
  // ⑳ ASCII 字符串区部分读（前 4 个寄存器 = 前 8 字符）
  await run(
    "FC03 读 0x0010 前 4 寄存器 → 返回前 8 字符",
    encodeReadRequest(slaveAddr, ASCII_STRING_REGION.start, 4),
    `01 ${asciiStringReadPduHex(stringRegisters.slice(0, 4))}`,
  );
}

export async function runSelfTest(defaultConfig, masterPort) {
  // 自测使用内建默认配置（基础表为空、默认规则），保证断言确定性；
  // 不读取 --config 指定的文件。基础表预置初始值供 FC01/FC02/FC04 断言；
  // 保持寄存器预置 ASCII 字符串区（0x0010–0x001F，16 寄存器 = 32 字符）供字符串断言。
  const stringRegisters = asciiToRegisters(ASCII_STRING_REGION.text);
  const registers = new Map();
  stringRegisters.forEach((value, index) => {
    registers.set(ASCII_STRING_REGION.start + index, value);
  });
  const config = {
    ...defaultConfig,
    registers,
    coils: new Map([[0x0000, 1]]),
    inputs: new Map([[0x0001, 1]]),
    inputRegisters: new Map([[0x0002, 0x1234]]),
    rules: DEFAULT_RULES,
  };
  // 设置 MAMEP_SELFTEST_DEBUG=1 可输出从站 [RX]/[TX] 与丢弃日志，便于诊断。
  const verbose = process.env.MAMEP_SELFTEST_DEBUG === "1";
  const slave = new ModbusRtuSlave(config, createLogger(verbose ? "debug" : "warn", verbose));
  console.log(`[self-test] 打开从站 ${config.port} 与主站 ${masterPort} ...`);
  await slave.open();
  const master = await openMaster(masterPort, config);
  // 端口刚打开时首帧传输可能被拆分/抖动，先稳定片刻再开始断言。
  await sleep(150);
  const request = createMasterRequest(master);
  const slaveAddr = config.slaveAddress;
  const TIMEOUT_MS = 400;
  const results = [];

  const run = async (name, bytes, expectedHex) => {
    const resp = await request(bytes, TIMEOUT_MS);
    const r = assertFrame(resp, expectedHex);
    results.push({ name, ok: r.ok });
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${name}${r.detail ? `  (${r.detail})` : ""}`);
    await sleep(25);
  };

  const runNoResponse = async (name, bytes) => {
    const resp = await request(bytes, TIMEOUT_MS);
    const ok = resp === null;
    results.push({ name, ok });
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${name}  (${ok ? "无响应，符合预期" : `意外收到 ${toHex(resp)}`})`,
    );
    await sleep(25);
  };

  await checkHoldingRegisters({ run, slaveAddr });
  await checkInvalidFramesAndTimeouts({ runNoResponse, slaveAddr });
  await checkTablesAndFixtures({ run, slaveAddr, stringRegisters });

  await master.close();
  await slave.close();

  const failed = results.filter((r) => !r.ok).length;
  console.log(
    `\n[self-test] ${results.length - failed}/${results.length} 通过${failed ? `，${failed} 项失败` : ""}`,
  );
  return failed === 0;
}
