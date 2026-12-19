import * as assert from "assert";
import {
  RTU_ROUTE,
  BASIC_COIL_ROUTE,
  rpcEnvelope,
  sessionStats,
  rtuProfile,
  registerRow,
} from "./helpers";

/**
 * VSCode RTU 闭环（硬性 P0）：经真实 HostMessage RPC 路径验证
 * 枚举 → 连接 → FC0x10 写 → FC03 读 → 状态 → 断开，全链路走 Extension Host
 * 的 Node Serial Adapter（MAMEP_FAKE_SERIAL=1 注入 DevFakeSerialFactory）。
 */
export async function runRtuLoop(): Promise<void> {
  // 1. serial-enumerate：应枚举出假端口 FAKE-1（下拉框数据源）。
  const enumerate = await rpcEnvelope("serial-enumerate");
  assert.strictEqual(enumerate.type, "response", "serial-enumerate should succeed");
  const ports = enumerate.payload as Array<{ portId: string; label: string }>;
  const fake = ports.find((p) => p.portId === "FAKE-1");
  assert.ok(fake !== undefined, "fake serial port FAKE-1 should be enumerated (MAMEP_FAKE_SERIAL)");

  // 2. session-connect。
  const connect = await rpcEnvelope("session-connect", {
    portId: "FAKE-1",
    profile: rtuProfile(),
    slaveAddress: 1,
  });
  assert.strictEqual(connect.type, "response", "session-connect should succeed");

  // 2.5 会话通信统计基线（连接后；sessionStats 为 dev 探针 comm-log 帧计数）。
  const baseline = await sessionStats();

  // 3. session-write-row：地址 1 写 0x1234（FC0x10）。
  const write = await rpcEnvelope("session-write-row", {
    row: registerRow(1, "1234"),
    route: RTU_ROUTE,
  });
  assert.strictEqual(
    write.type,
    "response",
    `session-write-row should succeed: ${JSON.stringify(write)}`,
  );
  assert.deepStrictEqual(write.payload, { kind: "write-succeeded-no-verify" });
  // 一次写入 = 恰好一次发送 + 一次收到（从站只收到一次）。
  const afterWrite = await sessionStats();
  assert.strictEqual(
    afterWrite.requestFrames - baseline.requestFrames,
    1,
    "one FC10 write should send exactly one request frame",
  );
  assert.strictEqual(
    afterWrite.responseFrames - baseline.responseFrames,
    1,
    "one FC10 write should receive exactly one response frame",
  );

  // 4. session-read-row：地址 1 读回 0x1234（FC03）。
  const read = await rpcEnvelope("session-read-row", {
    row: registerRow(1, ""),
    route: RTU_ROUTE,
  });
  assert.strictEqual(read.type, "response", "session-read-row should succeed");
  assert.strictEqual(read.payload, 0x1234, "FC03 read should return the value written via FC10");
  // 回归：一次读取在会话层恰好 1 次发送 + 1 次收到。
  // 「Comm Log 收发各两次、从站只收到一次」的重复投递根因在 Renderer 订阅层
  // （StrictMode 双挂载），由 apps/web 单测覆盖；此处保证会话层物理帧 1:1。
  const afterRead = await sessionStats();
  assert.strictEqual(
    afterRead.requestFrames - afterWrite.requestFrames,
    1,
    "one FC03 read should send exactly one request frame (slave receives once)",
  );
  assert.strictEqual(
    afterRead.responseFrames - afterWrite.responseFrames,
    1,
    "one FC03 read should receive exactly one response frame",
  );

  // 5. session-get-state：connected。
  const state = await rpcEnvelope("session-get-state");
  assert.strictEqual(state.type, "response");
  assert.strictEqual((state.payload as { connectionState: string }).connectionState, "connected");

  // 6. session-disconnect → disconnected。
  const disconnect = await rpcEnvelope("session-disconnect");
  assert.strictEqual(disconnect.type, "response", "session-disconnect should succeed");
  const stateAfter = await rpcEnvelope("session-get-state");
  assert.strictEqual(
    (stateAfter.payload as { connectionState: string }).connectionState,
    "disconnected",
  );
}

/**
 * VSCode 基础表 codec 闭环：经真实 HostMessage RPC 路径验证
 * session-connect 携带 protocol（modbus-basic-tables:coil）路由到 Extension Host
 * codecRegistry 的 BasicTablesCodec → FC01 读线圈 / FC0F 写线圈。
 */
export async function runBasicTableLoop(): Promise<void> {
  // 1. session-connect 带 protocol（线圈表 codecId）。
  const connect = await rpcEnvelope("session-connect", {
    portId: "FAKE-1",
    profile: rtuProfile(),
    slaveAddress: 1,
    protocol: "modbus-basic-tables:coil",
  });
  assert.strictEqual(connect.type, "response", "session-connect (coil codec) should succeed");

  const baseline = await sessionStats();

  // 2. session-write-row：地址 1 线圈写 ON（FC0F；verify off 专注 codec 路径）。
  const write = await rpcEnvelope("session-write-row", {
    row: registerRow(1, "1", 1, "bool"),
    writeVerify: { mode: "off", delayMs: null },
    route: BASIC_COIL_ROUTE,
  });
  assert.strictEqual(
    write.type,
    "response",
    `session-write-row (coil) should succeed: ${JSON.stringify(write)}`,
  );
  assert.deepStrictEqual(write.payload, { kind: "write-succeeded-no-verify" });
  const afterWrite = await sessionStats();
  assert.strictEqual(
    afterWrite.requestFrames - baseline.requestFrames,
    1,
    "one FC0F write should send exactly one request frame",
  );
  assert.strictEqual(
    afterWrite.responseFrames - baseline.responseFrames,
    1,
    "one FC0F write should receive exactly one response frame",
  );

  // 3. session-read-row：地址 1 读回 1（FC01 位解包）。
  const read = await rpcEnvelope("session-read-row", {
    row: registerRow(1, "", 1, "bool"),
    route: BASIC_COIL_ROUTE,
  });
  assert.strictEqual(read.type, "response", "session-read-row (coil) should succeed");
  assert.strictEqual(read.payload, 1, "FC01 read should return the coil ON value");
  const afterRead = await sessionStats();
  assert.strictEqual(
    afterRead.requestFrames - afterWrite.requestFrames,
    1,
    "one FC01 read should send exactly one request frame",
  );
  assert.strictEqual(
    afterRead.responseFrames - afterWrite.responseFrames,
    1,
    "one FC01 read should receive exactly one response frame",
  );

  // 4. session-disconnect → disconnected。
  const disconnect = await rpcEnvelope("session-disconnect");
  assert.strictEqual(disconnect.type, "response", "session-disconnect should succeed");
}

/**
 * VSCode 多寄存器范围行闭环：经真实 HostMessage RPC 路径验证
 * 连接 → FC0x10 多值写（registerCount 2）→ FC03 多值读（返回数组）→ 断开。
 * DevFakeSerial 支持 quantity>1（mustMultiStart 默认 null，地址 0x0000 读写正常）。
 */
export async function runRangeMultiLoop(): Promise<void> {
  const enumerate = await rpcEnvelope("serial-enumerate");
  assert.strictEqual(enumerate.type, "response", "serial-enumerate");
  const ports = enumerate.payload as Array<{ portId: string }>;
  assert.ok(
    ports.some((p) => p.portId === "FAKE-1"),
    "FAKE-1 should be enumerated",
  );

  const connect = await rpcEnvelope("session-connect", {
    portId: "FAKE-1",
    profile: rtuProfile(),
    slaveAddress: 1,
  });
  assert.strictEqual(connect.type, "response", "session-connect");

  // 多值写（registerCount 2）：一次 FC0x10 写 0x0000/0x0001 = 0xAAAA/0xBBBB。
  const write = await rpcEnvelope("session-write-row", {
    row: registerRow(0x0000, "AAAA BBBB", 2),
    route: RTU_ROUTE,
  });
  assert.strictEqual(write.type, "response", "session-write-row");
  assert.deepStrictEqual(write.payload, { kind: "write-succeeded-no-verify" });

  // 多值读（registerCount 2）：一次 FC03 返回 [0xAAAA, 0xBBBB]。
  const read = await rpcEnvelope("session-read-row", {
    row: registerRow(0x0000, "", 2),
    route: RTU_ROUTE,
  });
  assert.strictEqual(read.type, "response", "session-read-row");
  assert.deepStrictEqual(
    read.payload,
    [0xaaaa, 0xbbbb],
    "FC03 multi read should return both registers",
  );

  // 单读单值不回归：读 0x0000 返回单值 0xAAAA。
  const single = await rpcEnvelope("session-read-row", {
    row: registerRow(0x0000, "", 1),
    route: RTU_ROUTE,
  });
  assert.strictEqual(single.type, "response");
  assert.strictEqual(single.payload, 0xaaaa);

  await rpcEnvelope("session-disconnect");
}
