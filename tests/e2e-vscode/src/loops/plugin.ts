import * as assert from "assert";
import { createHash } from "node:crypto";
import { RTU_ROUTE, rpcEnvelope, sessionStats, rtuProfile, registerRow } from "./helpers";

/**
 * 宿主侧插件执行面闭环：经真实 HostMessage RPC 路径验证
 * Extension Host 从**同一份插件存储**（globalState）加载「已启用 + same-process」插件并执行，
 * 使其贡献的同步能力（addressTransform）真正作用于宿主会话：
 * 安装（plugin-store-save = 渲染端安装流程的等价载荷）→ 启用表级地址变换 →
 * 读用户地址 1 实际发送地址 0（变换前读回地址 1 的值，变换后读回地址 0 的值）→
 * 关闭变换回退 → 卸载（空存储）后变换不再生效（宿主注册表已清空，无残留）。
 *
 * 安装/卸载经 plugin-store-save（不弹文件对话框）：UI 安装流程由 tests/e2e-web
 * plugin-install.spec.ts（浏览器）与 tests/e2e-electron plugin-host-execution.spec.ts 覆盖；
 * 本用例专注**宿主侧执行与生效**这一唯一可在 Extension Host 观测的路径。
 * 插件载荷在测试内生成，不依赖具体插件的构建产物。
 */
export async function runPluginHostLoop(): Promise<void> {
  const manifest = {
    id: "fixture-offset",
    name: "Offset fixture",
    version: "1.0.0",
    apiVersion: "0.0",
    description: "Same-process address transform fixture.",
    platform: { web: true, node: true },
    permissions: [],
    requiredCapabilities: [],
    executionRequirements: {
      version: 0,
      requiredExecution: "same-process",
      reason: "Registers a synchronous address transform.",
    },
    translations: { "en-US": { offsetTitle: "Offset fixture" } },
    contributes: {
      addressTransforms: [
        {
          id: "offset",
          protocol: "rtu",
          titleKey: "offsetTitle",
          defaultConfig: { enabled: false },
        },
      ],
    },
  };
  const entrySource = `export const manifest = ${JSON.stringify(manifest)};
export function activate(ctx) {
  ctx.registries.addressTransform.register({
    id: "offset",
    protocol: "rtu",
    apply(value) { return { ok: true, value: value - 1 }; },
  });
}`;
  const resources = [
    {
      path: "extension.js",
      type: "javascript",
      encoding: "utf-8",
      content: entrySource,
    },
  ];
  const normalizedManifest = manifest;
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(
        Object.entries(value)
          .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
          .map(([key, item]) => [key, canonical(item)]),
      );
    }
    return value;
  };
  const integrity = {
    algorithm: "SHA-256",
    encoding: "utf-8",
    digest: createHash("sha256")
      .update(JSON.stringify(canonical({ manifest, resources })))
      .digest("hex"),
  };
  // The fixture models consent produced by the renderer confirmation step.
  const approval = {
    version: 0,
    contentDigest: createHash("sha256")
      .update(
        JSON.stringify(
          canonical({
            approvalVersion: 0,
            integrity,
            manifest: normalizedManifest,
            resources,
            executionMode: "same-process",
          }),
        ),
      )
      .digest("hex"),
    permissions: normalizedManifest.permissions,
  };
  const TRANSFORM_ID = "fixture-offset:offset";

  type PluginHostState = {
    plugins?: Array<{
      pluginId?: string;
      stage?: string;
      contributions?: { addressTransformIds?: string[] };
    }>;
  };
  const pluginHostState = async (): Promise<PluginHostState> => {
    const state = await rpcEnvelope("plugin-host-state");
    assert.strictEqual(state.type, "response", `plugin-host-state: ${JSON.stringify(state)}`);
    return state.payload as PluginHostState;
  };

  const waitForPluginState = async (
    predicate: (state: PluginHostState) => boolean,
    description: string,
  ): Promise<PluginHostState> => {
    const deadline = Date.now() + 10_000;
    let state = await pluginHostState();
    while (!predicate(state) && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      state = await pluginHostState();
    }
    assert.ok(predicate(state), `${description}: ${JSON.stringify(state)}`);
    return state;
  };

  const expectTransformActive = async (): Promise<void> => {
    const state = await waitForPluginState(
      (candidate) => {
        const plugin = candidate.plugins?.find((entry) => entry.pluginId === manifest.id);
        return (
          plugin?.stage === "active" &&
          JSON.stringify(plugin.contributions?.addressTransformIds) === JSON.stringify([TRANSFORM_ID])
        );
      },
      "plugin host state after install",
    );
    const plugin = state.plugins?.find((entry) => entry.pluginId === manifest.id);
    assert.deepStrictEqual(plugin?.contributions?.addressTransformIds, [TRANSFORM_ID]);
  };

  const readAt = async (address: number): Promise<unknown> => {
    const read = await rpcEnvelope("session-read-row", {
      row: registerRow(address, ""),
      route: RTU_ROUTE,
    });
    assert.strictEqual(read.type, "response", `session-read-row(${address})`);
    return read.payload;
  };
  const writeAt = async (address: number, value: string): Promise<void> => {
    const write = await rpcEnvelope("session-write-row", {
      row: registerRow(address, value),
      route: RTU_ROUTE,
    });
    assert.strictEqual(write.type, "response", `session-write-row(${address})`);
  };
  const setTransform = async (enabled: boolean): Promise<void> => {
    const result = await rpcEnvelope(
      "session-set-address-transform",
      enabled ? { transformId: TRANSFORM_ID, enabled } : null,
    );
    assert.strictEqual(result.type, "response", "session-set-address-transform");
  };

  // 1. 安装同进程可执行插件（渲染端 plugin-store-save 的等价载荷）。
  const saved = await rpcEnvelope("plugin-store-save", {
    data: {
      schemaVersion: 0,
      plugins: [
        {
          manifest: normalizedManifest,
          approval,
          enabled: true,
          resources,
          integrity,
          executionMode: "same-process",
        },
      ],
    },
  });
  assert.strictEqual(saved.type, "response", "plugin-store-save should succeed");
  // 查询会等待 HostPluginRuntime.sync，并确认变换已真正注册，避免固定时长等待造成全量负载下的竞态。
  await expectTransformActive();

  try {
    // 2. 连接 RTU，种子寄存器：地址 0 = 0x1111、地址 1 = 0x2222。
    const connect = await rpcEnvelope("session-connect", {
      portId: "FAKE-1",
      profile: rtuProfile(),
      slaveAddress: 1,
    });
    assert.strictEqual(connect.type, "response", "session-connect");
    await writeAt(0, "1111");
    await writeAt(1, "2222");

    // 3. 未启用变换：读用户地址 1 → 地址 1 的值。
    assert.strictEqual(
      await readAt(1),
      0x2222,
      "without transform the user address must be sent unchanged",
    );

    // 4. 启用插件变换（sent = user − 1）→ 读用户地址 1 实际发送 0（返回地址 0 的值）。
    await setTransform(true);
    assert.strictEqual(
      await readAt(1),
      0x1111,
      "host plugin address transform should be applied (sent address 0)",
    );

    // 5. 关闭变换 → 读回退到地址 1 的值。
    await setTransform(false);
    assert.strictEqual(
      await readAt(1),
      0x2222,
      "disabling the transform must restore the user address",
    );

    await rpcEnvelope("session-disconnect");

    // 6. 卸载后继续使用原变换必须阻止发包，主动清除变换后才能通信。
    const cleared = await rpcEnvelope("plugin-store-save", {
      data: { schemaVersion: 0, plugins: [] },
    });
    assert.strictEqual(cleared.type, "response", "plugin-store-save (uninstall) should succeed");
    await waitForPluginState(
      (state) => !state.plugins?.some((entry) => entry.pluginId === manifest.id),
      "plugin host state after uninstall",
    );

    const reconnect = await rpcEnvelope("session-connect", {
      portId: "FAKE-1",
      profile: rtuProfile(),
      slaveAddress: 1,
    });
    assert.strictEqual(reconnect.type, "response", "session-connect (after uninstall)");
    await setTransform(true);
    const before = await sessionStats();
    const blocked = await rpcEnvelope("session-read-row", {
      row: registerRow(1, ""),
      route: RTU_ROUTE,
    });
    assert.equal(blocked.type, "error", "a missing transform must block the read");
    assert.equal((await sessionStats()).requestFrames, before.requestFrames);
    await setTransform(false);
    assert.equal(await readAt(1), 0x2222);
    await rpcEnvelope("session-disconnect");
  } finally {
    // 兜底清理：确保插件存储为空（避免影响后续/重复运行）。
    await rpcEnvelope("plugin-store-save", {
      data: { schemaVersion: 0, plugins: [] },
    });
  }
}
