import { extensionResources, packageContent } from "@mamep2026/plugin-api/host";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PluginRegistry,
  createPluginApproval,
  createPluginIntegrity,
  createUnavailableSyncRegistries,
  parsePluginJson,
  parsePluginStoreData,
  pluginManifestSchema,
  pluginStoreDataSchema,
  runtimeFromLocalEntry,
  verifyPluginIntegrity,
  type PluginCommunicationApi,
  type PluginStoreData,
  type PluginStorePort,
  type StoredPlugin,
} from "@mamep2026/plugin-api/host";
import {
  createHostPluginRuntime,
  loadNodePluginEntry,
} from "@mamep2026/platform-node/plugin";
import { createPluginTestHarness } from "@mamep2026/test-kit/plugin";
import { MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID, manifest } from "../../src/plugin";

const pluginId = MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID;
const manifestForStore = pluginManifestSchema.parse(manifest);
const hash = async (content: string) =>
  createHash("sha256").update(content).digest("hex");

let source = "";

beforeAll(async () => {
  const built = await build({
    entryPoints: [fileURLToPath(new URL("../../src/plugin.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2020",
  });
  source = built.outputFiles[0]?.text ?? "";
  expect(source).not.toBe("");
}, 30_000);

/** 与生产存储一致：保存前校验完整快照，读取时按 v0 Schema 解析。 */
class ValidatingPluginStore implements PluginStorePort {
  private data: PluginStoreData = { schemaVersion: 0, plugins: [] };

  async load() {
    return parsePluginStoreData(structuredClone(this.data));
  }

  async save(next: PluginStoreData) {
    const parsed = pluginStoreDataSchema.safeParse(next);
    if (!parsed.success) {
      throw new Error(`plugin store schema invalid: ${parsed.error.message}`);
    }
    this.data = parsed.data;
    return { ok: true as const, value: undefined };
  }
}

async function installRecord(): Promise<StoredPlugin> {
  const record: StoredPlugin = {
    manifest: manifestForStore,
    enabled: true,
    resources: extensionResources(source),
    integrity: await createPluginIntegrity(
      packageContent(manifestForStore, extensionResources(source)),
      hash,
    ),
    executionMode: "same-process",
  };
  return { ...record, approval: await createPluginApproval(record, hash) };
}

function contributionRegistry(): ContributionPointRegistry {
  const registry = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS) {
    registry.registerPoint(point);
  }
  return registry;
}

describe("memobus-rom-ram-enter 安装与运行集成", () => {
  it("分发包和安装记录通过生产校验路径（含 JSON 往返）", async () => {
    const record = await installRecord();
    const distribution = {
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest: record.manifest,
      resources: record.resources,
      integrity: record.integrity,
    };

    const parsedPackage = parsePluginJson(JSON.stringify(distribution));
    expect(parsedPackage.ok).toBe(true);
    if (!parsedPackage.ok)
      throw new Error(parsedPackage.error.technicalMessage);
    expect(parsedPackage.value.manifest.id).toBe(pluginId);
    expect((await verifyPluginIntegrity(distribution, hash)).ok).toBe(true);

    const storeData = { schemaVersion: 0 as const, plugins: [record] };
    expect(pluginStoreDataSchema.safeParse(storeData).success).toBe(true);
    const roundTrip = parsePluginStoreData(
      JSON.parse(JSON.stringify(storeData)),
    );
    expect(roundTrip.ok).toBe(true);
    if (!roundTrip.ok) throw new Error(roundTrip.error.technicalMessage);
    expect(roundTrip.value.plugins.map((plugin) => plugin.manifest.id)).toEqual(
      [pluginId],
    );
    expect(roundTrip.value.plugins[0]?.approval).toEqual(record.approval);
  });

  it("安装、禁用、恢复和卸载都经过校验型存储持久化", async () => {
    const store = new ValidatingPluginStore();
    const fixture = createPluginTestHarness(store);
    const runtime = createHostPluginRuntime({ store });
    const record = await installRecord();
    fixture.registry.configureHostContributions(true);

    const sync = async () => {
      expect((await fixture.persistence.flush()).ok).toBe(true);
      await runtime.sync();
      fixture.registry.applyHostSnapshot(runtime.getSnapshot());
    };
    const stored = async (): Promise<StoredPlugin[]> => {
      const loaded = await store.load();
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) throw new Error(loaded.error.technicalMessage);
      return loaded.value.plugins;
    };

    try {
      expect(
        fixture.registry.register(record.manifest, {
          source: "installed",
          resources: extensionResources(source),
          ...(record.integrity !== undefined
            ? { integrity: record.integrity }
            : {}),
          executionMode: "same-process",
          ...(record.approval !== undefined
            ? { approval: record.approval }
            : {}),
          approvedPermissions: record.approval?.permissions ?? [],
        }).ok,
      ).toBe(true);
      await sync();
      expect(await stored()).toMatchObject([{ enabled: true }]);
      expect(fixture.registry.getContributions("menus")).toHaveLength(
        1,
      );
      expect(runtime.getSnapshot().plugins[0]).toMatchObject({
        pluginId,
        stage: "active",
      });

      await fixture.registry.setEnabled(pluginId, false);
      await sync();
      expect(await stored()).toMatchObject([{ enabled: false }]);
      expect(fixture.registry.getContributions("menus")).toEqual([]);

      await fixture.registry.setEnabled(pluginId, true);
      await sync();
      expect(await stored()).toMatchObject([{ enabled: true }]);

      // 模拟应用重启：从同一份存储记录重新加载分发入口。
      const saved = (await stored())[0];
      if (saved?.resources?.[0]?.content === undefined)
        throw new Error("missing plugin entry source");
      const loadedEntry = await loadNodePluginEntry(saved.resources[0].content);
      expect(loadedEntry.ok).toBe(true);
      if (!loadedEntry.ok) throw new Error(loadedEntry.error.technicalMessage);
      const restarted = createPluginTestHarness(store);
      expect(
        restarted.registry.register(saved.manifest, {
          source: "installed",
          enabled: saved.enabled,
          resources: saved.resources,
          ...(saved.integrity !== undefined
            ? { integrity: saved.integrity }
            : {}),
          ...(saved.executionMode !== undefined
            ? { executionMode: saved.executionMode }
            : {}),
          ...(saved.approval !== undefined ? { approval: saved.approval } : {}),
          runtime: runtimeFromLocalEntry(loadedEntry.value),
        }).ok,
      ).toBe(true);
      expect(restarted.registry.getLifecycleState(pluginId)).toBe("active");
      expect(restarted.registry.getContributions("menus")).toHaveLength(
        1,
      );
      await restarted.dispose();

      expect(fixture.registry.unregister(pluginId).ok).toBe(true);
      await sync();
      expect(await stored()).toEqual([]);
    } finally {
      runtime.dispose();
      await fixture.dispose();
    }
  });

  it("分发入口的工具栏处理器写 0900H/0910H，并在禁用后失效", async () => {
    const loadedEntry = await loadNodePluginEntry(source);
    expect(loadedEntry.ok).toBe(true);
    if (!loadedEntry.ok) throw new Error(loadedEntry.error.technicalMessage);
    const writes: Array<{ address: number; values: number[] }> = [];
    const communicationApiFactory = vi.fn(
      (_pluginId: string): PluginCommunicationApi => ({
        readRegisters: vi.fn(async () => ({ ok: true as const, value: [0] })),
        writeRegisters: vi.fn(
          async (request: { address: number; values: number[] }) => {
            writes.push(request);
            return { ok: true as const, value: undefined };
          },
        ),
      }),
    );
    const registry = new PluginRegistry({
      contributionRegistry: contributionRegistry(),
      syncRegistries: createUnavailableSyncRegistries(),
      communicationApiFactory,
    });
    const record = await installRecord();
    expect(
      registry.register(loadedEntry.value.manifest, {
        source: "installed",
        runtime: runtimeFromLocalEntry(loadedEntry.value),
        resources: extensionResources(source),
        ...(record.integrity !== undefined
          ? { integrity: record.integrity }
          : {}),
        executionMode: "same-process",
        ...(record.approval !== undefined ? { approval: record.approval } : {}),
        approvedPermissions: ["communication", "device-write"],
      }).ok,
    ).toBe(true);

    // 分发包清单不声明目标表：核心只读表也能触发设备级 Enter 动作。
    for (const sheetType of ["coil", "discrete-input", "input-register"]) {
      expect(
        registry.canExecuteCommand(
          pluginId,
          "enter-rom",
          sheetType,
        ),
      ).toBe(true);
    }

    expect(
      await registry.executeCommand(pluginId, "enter-rom", {
        sheetType: "coil",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await registry.executeCommand(pluginId, "enter-ram", {
        sheetType: "input-register",
      }),
    ).toMatchObject({ ok: true });
    expect(writes).toEqual([
      { address: 0x0900, values: [0] },
      { address: 0x0910, values: [0] },
    ]);

    registry.setEnabled(pluginId, false);
    expect(
      (
        await registry.executeCommand(pluginId, "enter-rom", {
          })
      ).ok,
    ).toBe(false);
    expect(writes).toHaveLength(2);
    await registry.dispose();
  });
});
