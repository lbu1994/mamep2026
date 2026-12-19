import * as assert from "assert";
import { TCP_ROUTE, sleep, rpcEnvelope, registerRow } from "./helpers";

/** TCP 连接配置（MAMEP_FAKE_TCP 假设备 127.0.0.1:1502，与 UI Connection Settings 一致）。 */
function tcpProfile(): Record<string, unknown> {
  return {
    id: "e2e-tcp-conn",
    name: "TCP",
    protocol: "tcp",
    host: "127.0.0.1",
    port: 1502,
    unitId: 0,
    connectTimeoutMs: 5000,
    requestTimeoutMs: 1000,
    retryCount: 1,
    autoReconnect: false,
  };
}

/**
 * VSCode TCP 闭环（两端 TCP 接线）：经真实 HostMessage RPC 路径验证
 * 连接 → FC0x10 写 → FC03 读 → 状态 → 断开（MAMEP_FAKE_TCP=1 的 DevFakeTcpServer）。
 */
export async function runTcpLoop(): Promise<void> {
  // 1. session-tcp-connect（profile 即连接参数，无串口句柄）。
  const connect = await rpcEnvelope("session-tcp-connect", {
    profile: tcpProfile(),
  });
  assert.strictEqual(connect.type, "response", "session-tcp-connect should succeed");

  // 2. session-write-row：地址 1 写 0x1234（FC0x10）。
  const write = await rpcEnvelope("session-write-row", {
    row: registerRow(1, "1234"),
    route: TCP_ROUTE,
  });
  assert.strictEqual(write.type, "response", "session-write-row (tcp) should succeed");
  assert.deepStrictEqual(write.payload, { kind: "write-succeeded-no-verify" });

  // 3. session-read-row：地址 1 读回 0x1234（FC03）。
  const read = await rpcEnvelope("session-read-row", {
    row: registerRow(1, ""),
    route: TCP_ROUTE,
  });
  assert.strictEqual(read.type, "response", "session-read-row (tcp) should succeed");
  assert.strictEqual(
    read.payload,
    0x1234,
    "FC03 read should return the value written via FC10 (tcp)",
  );

  // 4. session-get-state：connected。
  const state = await rpcEnvelope("session-get-state");
  assert.strictEqual(state.type, "response");
  assert.strictEqual((state.payload as { connectionState: string }).connectionState, "connected");

  // 5. session-disconnect → disconnected。
  const disconnect = await rpcEnvelope("session-disconnect");
  assert.strictEqual(disconnect.type, "response", "session-disconnect (tcp) should succeed");
}

/**
 * TCP Unit ID 会话内动态修改（已知限制打通）：经真实 HostMessage
 * RPC 路径验证 session-set-unit-id 新 kind——连接后改 Unit ID → FC10 写 + FC03 读仍成功
 * （DevFakeTcpServer 回显请求帧 unitId；帧级 unitId 断言由 communication/application
 * 单测与 Electron e2e 覆盖，本用例验证新 kind 全链路接线 + 会话改后不破坏读写）。
 */
export async function runUnitIdLoop(): Promise<void> {
  // 1. 连接 TCP（profile.unitId=0）。
  const connect = await rpcEnvelope("session-tcp-connect", {
    profile: tcpProfile(),
  });
  assert.strictEqual(connect.type, "response", "session-tcp-connect should succeed");

  // 2. 会话内动态修改 Unit ID 为 9（新 kind）。
  const setUnitId = await rpcEnvelope("session-set-unit-id", { unitId: 9 });
  assert.strictEqual(setUnitId.type, "response", "session-set-unit-id should succeed");

  // 3. 写 + 读回：Unit ID 修改后读写闭环不破坏。
  const unitAdjustedRoute = { unitAddress: 9, protocol: "tcp" };
  const write = await rpcEnvelope("session-write-row", {
    row: registerRow(0x0009, "5A5A"),
    route: unitAdjustedRoute,
  });
  assert.strictEqual(
    write.type,
    "response",
    "session-write-row (after set-unit-id) should succeed",
  );
  assert.deepStrictEqual(write.payload, { kind: "write-succeeded-no-verify" });
  const read = await rpcEnvelope("session-read-row", {
    row: registerRow(0x0009, ""),
    route: unitAdjustedRoute,
  });
  assert.strictEqual(read.type, "response", "session-read-row (after set-unit-id) should succeed");
  assert.strictEqual(
    read.payload,
    0x5a5a,
    "FC03 read should return the value written after Unit ID change",
  );

  // 4. 断开。
  const disconnect = await rpcEnvelope("session-disconnect");
  assert.strictEqual(
    disconnect.type,
    "response",
    "session-disconnect (after set-unit-id) should succeed",
  );
}

/**
 * 远程批任务取消：经真实 HostMessage RPC 路径验证
 * session-batch-read（携带 batchId）→ 中途 session-batch-cancel → 汇总 cancelledCount > 0。
 * 扩展宿主消息处理为并发（onDidReceiveMessage void 分发），取消消息在批任务进行中到达；
 * 批任务逐行发送（无 Rx Delay 间隔），靠假设备响应延迟提供可取消窗口。
 */
export async function runBatchCancelLoop(): Promise<void> {
  // 1. 连接 TCP（假设备 127.0.0.1:1502）。
  const connect = await rpcEnvelope("session-tcp-connect", {
    profile: tcpProfile(),
  });
  assert.strictEqual(connect.type, "response", "session-tcp-connect should succeed");

  // 2. 发起多行全表读取（batchId 由调用方指定；渲染端语义为 createBatchId）。
  const batchId = "e2e-batch-cancel-1";
  const rows = Array.from({ length: 20 }, (_, i) => ({
    key: `row-${i}`,
    sheetId: "sheet-1",
    address: 0x0100 + i,
  }));
  const batchPromise = rpcEnvelope("session-batch-read", {
    batchId,
    rows,
    route: TCP_ROUTE,
  });

  // 3. 给批任务启动时间，随后取消（取消在批任务进行中到达）。
  await sleep(80);
  const cancel = await rpcEnvelope("session-batch-cancel", { batchId });
  assert.strictEqual(cancel.type, "response", "session-batch-cancel should succeed");

  // 4. 批任务汇总：cancelledCount > 0（在飞行数有限，其余排队取消）。
  const batch = await batchPromise;
  assert.strictEqual(
    batch.type,
    "response",
    `session-batch-read should return summary: ${JSON.stringify(batch)}`,
  );
  const summary = (batch.payload as { summary: { cancelledCount: number } }).summary;
  assert.ok(
    summary.cancelledCount > 0,
    `cancelled batch should count cancelled rows, got ${summary.cancelledCount}`,
  );

  // 5. 断开。
  const disconnect = await rpcEnvelope("session-disconnect");
  assert.strictEqual(disconnect.type, "response", "session-disconnect should succeed");
}

/**
 * TCP 自动重连闭环（PRD §8.3 P1 已知限制打通）：经真实 HostMessage
 * RPC 路径验证 autoReconnect=true 连接 → debug:fake-tcp-drop 探针强制断线（MAMEP_FAKE_TCP
 * 假设备）→ ReconnectCoordinator 自动重连（指数退避首个间隔 1s）→ 状态回 connected →
 * 新会话读写仍可用。用户断开不重连/失败达上限等由 application 单测与 Electron e2e 覆盖。
 */
export async function runReconnectLoop(): Promise<void> {
  // 1. 连接 TCP（autoReconnect=true，假设备 127.0.0.1:1502）。
  const profile = tcpProfile();
  profile.autoReconnect = true;
  const connect = await rpcEnvelope("session-tcp-connect", { profile });
  assert.strictEqual(
    connect.type,
    "response",
    "session-tcp-connect (auto-reconnect) should succeed",
  );

  const connected = await rpcEnvelope("session-get-state");
  assert.strictEqual(
    (connected.payload as { connectionState: string }).connectionState,
    "connected",
  );

  // 2. 强制断线（dev 探针：断开假 TCP 设备当前客户端）。
  const drop = await rpcEnvelope("debug:fake-tcp-drop");
  assert.strictEqual(drop.type, "response", "debug:fake-tcp-drop");
  assert.strictEqual(
    (drop.payload as { dropped: boolean }).dropped,
    true,
    "fake tcp device should have a client to drop",
  );

  // 3. 离开 connected（interrupted / reconnect-waiting / reconnecting）。
  let leftConnected = false;
  for (let i = 0; i < 50; i += 1) {
    await sleep(100);
    const state = await rpcEnvelope("session-get-state");
    const cs = (state.payload as { connectionState: string }).connectionState;
    if (cs !== "connected") {
      leftConnected = true;
      break;
    }
  }
  assert.ok(leftConnected, "TCP should leave connected after the fake device drops the connection");

  // 4. 自动重连：轮询直到回到 connected（首个退避间隔 1s，兜底 10s）。
  let backToConnected = false;
  for (let i = 0; i < 100; i += 1) {
    await sleep(100);
    const state = await rpcEnvelope("session-get-state");
    if ((state.payload as { connectionState: string }).connectionState === "connected") {
      backToConnected = true;
      break;
    }
  }
  assert.ok(
    backToConnected,
    "TCP should auto-reconnect after the fake device drops the connection",
  );

  // 5. 重连后的新会话读写仍可用。
  const write = await rpcEnvelope("session-write-row", {
    row: registerRow(0x0001, "0A0B"),
    route: TCP_ROUTE,
  });
  assert.strictEqual(write.type, "response", "session-write-row (after reconnect) should succeed");
  assert.deepStrictEqual(write.payload, { kind: "write-succeeded-no-verify" });
  const read = await rpcEnvelope("session-read-row", {
    row: registerRow(0x0001, ""),
    route: TCP_ROUTE,
  });
  assert.strictEqual(read.type, "response", "session-read-row (after reconnect) should succeed");
  assert.strictEqual(read.payload, 0x0a0b, "FC03 read should work after reconnect");

  // 6. 断开。
  const disconnect = await rpcEnvelope("session-disconnect");
  assert.strictEqual(
    disconnect.type,
    "response",
    "session-disconnect (after reconnect) should succeed",
  );
}
