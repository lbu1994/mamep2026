import {
  holdingFixtures,
  EXCEPTION_ILLEGAL_DATA_ADDRESS,
  EXCEPTION_ILLEGAL_DATA_VALUE,
  EXCEPTION_ILLEGAL_FUNCTION,
  FUNCTION_READ_COILS,
  FUNCTION_READ_HOLDING,
  FUNCTION_WRITE_MULTIPLE,
  FUNCTION_WRITE_MULTIPLE_COILS,
  TABLE_TYPE_COIL,
  TABLE_TYPE_DISCRETE_INPUT,
  TABLE_TYPE_INPUT_REGISTER,
  matchRule,
  packRawBits,
  toHex,
  unpackRawBits,
} from "./modbus-core.mjs";

export function readHoldingRegisters(
  server,
  { socket, tid, pdu, rule, addrHex, unitId, functionCode, address },
) {
  const behavior = rule?.read ?? { kind: "normal" };
  if (behavior.kind === "no-response") {
    server.log.info(`no-response：读 ${addrHex} 不回帧`);
    return;
  }
  if (behavior.kind === "exception") {
    server.logException(functionCode, behavior.exceptionCode, addrHex);
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([functionCode | 0x80, behavior.exceptionCode]),
      behavior,
    );
    return;
  }
  // PDU：fc + addr(2) + qty(2)
  const quantity = ((pdu[3] ?? 0) << 8) | (pdu[4] ?? 0);
  // must-multi 区：单读返回非法数据地址异常。
  if (rule?.mustMulti === true && quantity === 1) {
    server.logException(functionCode, EXCEPTION_ILLEGAL_DATA_ADDRESS, addrHex);
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([functionCode | 0x80, EXCEPTION_ILLEGAL_DATA_ADDRESS]),
      behavior,
    );
    return;
  }
  // normal / write-value-gate（读按正常处理）：返回 quantity 个寄存器值（默认 0）。
  const values = [];
  for (let i = 0; i < quantity; i++) {
    values.push(server.getRegister(address + i));
  }
  server.log.debug(
    `读 ${addrHex} × ${quantity} → [${values
      .map((v) => `0x${v.toString(16).toUpperCase().padStart(4, "0")}`)
      .join(", ")}]`,
  );
  server.respond(
    socket,
    tid,
    unitId,
    Uint8Array.from([
      FUNCTION_READ_HOLDING,
      quantity * 2,
      ...values.flatMap((v) => [(v >> 8) & 0xff, v & 0xff]),
    ]),
    behavior,
  );
  return;
}

function acknowledgeWrite(server, socket, tid, unitId, address, quantity, behavior) {
  server.respond(
    socket,
    tid,
    unitId,
    Uint8Array.from([
      FUNCTION_WRITE_MULTIPLE,
      (address >> 8) & 0xff,
      address & 0xff,
      (quantity >> 8) & 0xff,
      quantity & 0xff,
    ]),
    behavior,
  );
}

export function writeHoldingRegisters(
  server,
  { socket, tid, pdu, rule, addrHex, unitId, functionCode, address },
) {
  const behavior = rule?.write ?? { kind: "normal" };
  // PDU：fc + addr(2) + qty(2) + byteCount(1) + values(2N)
  const quantity = ((pdu[3] ?? 0) << 8) | (pdu[4] ?? 0);
  const values = [];
  for (let i = 0; i < quantity; i++) {
    values.push(((pdu[6 + i * 2] ?? 0) << 8) | (pdu[7 + i * 2] ?? 0));
  }
  const value = values[0] ?? 0;
  if (behavior.kind === "no-response") {
    server.log.info(`no-response：写 ${addrHex} 不回帧`);
    return;
  }
  if (behavior.kind === "exception") {
    server.logException(functionCode, behavior.exceptionCode, addrHex);
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([functionCode | 0x80, behavior.exceptionCode]),
      behavior,
    );
    return;
  }
  // must-multi 区：单写返回非法数据地址异常。
  if (rule?.mustMulti === true && quantity === 1) {
    server.logException(functionCode, EXCEPTION_ILLEGAL_DATA_ADDRESS, addrHex);
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([functionCode | 0x80, EXCEPTION_ILLEGAL_DATA_ADDRESS]),
      behavior,
    );
    return;
  }
  if (behavior.kind === "write-value-gate" && values.some((v) => v > behavior.maxValue)) {
    server.log.warn(
      `写 ${addrHex} = 0x${value.toString(16).toUpperCase()} 超出上限 0x${behavior.maxValue.toString(16).toUpperCase()}，回异常 0x03`,
    );
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([FUNCTION_WRITE_MULTIPLE | 0x80, EXCEPTION_ILLEGAL_DATA_VALUE]),
      behavior,
    );
    return;
  }
  if (behavior.kind === "write-ignore") {
    // 写忽略区：回执成功但**不实际写入**（模拟设备「写不生效」——写入后回读仍为旧值）。
    server.log.warn(`写 ${addrHex} × ${quantity}（写忽略区：回执成功但不落盘）`);
    acknowledgeWrite(server, socket, tid, unitId, address, quantity, behavior);
    return;
  }
  for (let i = 0; i < quantity; i++) {
    server.registers.set((address + i) & 0xffff, (values[i] ?? 0) & 0xffff);
  }
  server.log.debug(
    `写 ${addrHex} × ${quantity} ← [${values
      .map((v) => `0x${v.toString(16).toUpperCase().padStart(4, "0")}`)
      .join(", ")}]（寄存器 ${server.registers.size} 个）`,
  );
  acknowledgeWrite(server, socket, tid, unitId, address, quantity, behavior);
  return;
}

export function readBits(server, { socket, tid, pdu, addrHex, unitId, functionCode, address }) {
  const tableType =
    functionCode === FUNCTION_READ_COILS ? TABLE_TYPE_COIL : TABLE_TYPE_DISCRETE_INPUT;
  const readRule = matchRule(server.config.rules, address, tableType);
  const behavior = readRule?.read ?? { kind: "normal" };
  if (behavior.kind === "no-response") {
    server.log.info(`no-response：读 ${addrHex} 不回帧`);
    return;
  }
  if (behavior.kind === "exception") {
    server.logException(functionCode, behavior.exceptionCode, addrHex);
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([functionCode | 0x80, behavior.exceptionCode]),
      behavior,
    );
    return;
  }
  const quantity = ((pdu[3] ?? 0) << 8) | (pdu[4] ?? 0);
  const map = functionCode === FUNCTION_READ_COILS ? server.coils : server.inputs;
  const data = packRawBits(map, address, quantity);
  server.log.debug(`读 ${addrHex} × ${quantity} 位 → [${toHex(data)}]`);
  server.respond(
    socket,
    tid,
    unitId,
    Uint8Array.from([functionCode, data.length, ...data]),
    behavior,
  );
  return;
}

export function readInputRegisters(
  server,
  { socket, tid, pdu, addrHex, unitId, functionCode, address },
) {
  const readRule = matchRule(server.config.rules, address, TABLE_TYPE_INPUT_REGISTER);
  const behavior = readRule?.read ?? { kind: "normal" };
  if (behavior.kind === "no-response") {
    server.log.info(`no-response：读 ${addrHex} 不回帧`);
    return;
  }
  if (behavior.kind === "exception") {
    server.logException(functionCode, behavior.exceptionCode, addrHex);
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([functionCode | 0x80, behavior.exceptionCode]),
      behavior,
    );
    return;
  }
  const quantity = ((pdu[3] ?? 0) << 8) | (pdu[4] ?? 0);
  const values = [];
  for (let i = 0; i < quantity; i++) {
    values.push(server.inputRegisters.get((address + i) & 0xffff) ?? 0);
  }
  server.log.debug(
    `读 ${addrHex} × ${quantity} → [${values
      .map((v) => `0x${v.toString(16).toUpperCase().padStart(4, "0")}`)
      .join(", ")}]`,
  );
  server.respond(
    socket,
    tid,
    unitId,
    Uint8Array.from([
      functionCode,
      quantity * 2,
      ...values.flatMap((v) => [(v >> 8) & 0xff, v & 0xff]),
    ]),
    behavior,
  );
  return;
}

export function writeCoils(server, { socket, tid, pdu, addrHex, unitId, functionCode, address }) {
  const writeRule = matchRule(server.config.rules, address, TABLE_TYPE_COIL);
  const behavior = writeRule?.write ?? { kind: "normal" };
  const quantity = ((pdu[3] ?? 0) << 8) | (pdu[4] ?? 0);
  const byteCount = pdu[5] ?? 0;
  if (behavior.kind === "no-response") {
    server.log.info(`no-response：写 ${addrHex} 不回帧`);
    return;
  }
  if (behavior.kind === "exception") {
    server.logException(functionCode, behavior.exceptionCode, addrHex);
    server.respond(
      socket,
      tid,
      unitId,
      Uint8Array.from([functionCode | 0x80, behavior.exceptionCode]),
      behavior,
    );
    return;
  }
  const bits = unpackRawBits(pdu, 6, byteCount, quantity);
  if (behavior.kind === "write-ignore") {
    server.log.warn(`写 ${addrHex} × ${quantity}（写忽略区：回执成功但不落盘）`);
  } else {
    for (let i = 0; i < quantity; i++) {
      server.coils.set((address + i) & 0xffff, bits[i] ?? 0);
    }
  }
  server.respond(
    socket,
    tid,
    unitId,
    Uint8Array.from([
      FUNCTION_WRITE_MULTIPLE_COILS,
      (address >> 8) & 0xff,
      address & 0xff,
      (quantity >> 8) & 0xff,
      quantity & 0xff,
    ]),
    behavior,
  );
  return;
}

export function handleExtension(
  server,
  { socket, tid, pdu, rule, addrHex, unitId, functionCode, address },
) {
  const extension = holdingFixtures.find(
    ({ read, write }) => read === functionCode || write === functionCode,
  );
  if (extension) {
    const behavior =
      functionCode === extension.read
        ? (rule?.read ?? { kind: "normal" })
        : (rule?.write ?? { kind: "normal" });
    if (behavior.kind === "no-response") {
      server.log.info(
        `no-response：${functionCode === extension.read ? "读" : "写"} ${addrHex} 不回帧`,
      );
      return;
    }
    if (behavior.kind === "exception") {
      server.logException(functionCode, behavior.exceptionCode, addrHex);
      server.respond(
        socket,
        tid,
        unitId,
        Uint8Array.from([functionCode | 0x80, behavior.exceptionCode]),
        behavior,
      );
      return;
    }
    const quantity = ((pdu[3] ?? 0) << 8) | (pdu[4] ?? 0);
    if (functionCode === extension.read) {
      const values = [];
      for (let i = 0; i < quantity; i++) {
        values.push(server.getRegister(address + i));
      }
      server.log.debug(
        `读 ${addrHex} × ${quantity} → [${values
          .map((v) => `0x${v.toString(16).toUpperCase().padStart(4, "0")}`)
          .join(", ")}]`,
      );
      server.respond(
        socket,
        tid,
        unitId,
        Uint8Array.from([
          functionCode,
          quantity * 2,
          ...values.flatMap((v) => [(v >> 8) & 0xff, v & 0xff]),
        ]),
        behavior,
      );
    } else {
      for (let i = 0; i < quantity; i++) {
        const hi = pdu[6 + i * 2] ?? 0;
        const lo = pdu[7 + i * 2] ?? 0;
        server.registers.set((address + i) & 0xffff, ((hi << 8) | lo) & 0xffff);
      }
      server.log.debug(
        `写 ${addrHex} × ${quantity} ← [${Array.from(
          { length: quantity },
          (_, i) =>
            `0x${server
              .getRegister(address + i)
              .toString(16)
              .toUpperCase()
              .padStart(4, "0")}`,
        ).join(", ")}]`,
      );
      server.respond(
        socket,
        tid,
        unitId,
        Uint8Array.from([
          functionCode,
          (address >> 8) & 0xff,
          address & 0xff,
          (quantity >> 8) & 0xff,
          quantity & 0xff,
        ]),
        behavior,
      );
    }
    return;
  }

  // 不支持的功能码：回异常响应（0x01 非法功能）。
  server.log.warn(
    `不支持的功能码 0x${functionCode.toString(16).toUpperCase().padStart(2, "0")}，回异常 0x01`,
  );
  server.respond(
    socket,
    tid,
    unitId,
    Uint8Array.from([functionCode | 0x80, EXCEPTION_ILLEGAL_FUNCTION]),
    { kind: "normal" },
  );
}
