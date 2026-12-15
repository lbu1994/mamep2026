import { extensionResources } from "@mamep2026/plugin-api/host";
import { describe, expect, it } from "vitest";
import { createCodecRegistry } from "@mamep2026/communication";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PLUGIN_API_VERSION,
  PluginRegistry,
  createAddressAliasRegistry,
  createAddressTransformRegistry,
  createUnavailableSyncRegistries,
  createDataTypeRegistry,
  runtimeFromLocalEntry,
  type PluginHostSyncRegistries,
} from "@mamep2026/plugin-api/host";
import * as pluginEntry from "./plugin";
import {
  YASKAWA_MEMOBUS_PLUGIN_ID,
  YASKAWA_MEMOBUS_PROTOCOL_ID,
} from "./plugin";

/**
 * 装配测试夹具：真 codec 注册表作为同步注册面，按装配层同样方式把单文件 entry
 * 注册为 installed + same-process 插件。
 */
function makeHarness() {
  const contributionRegistry = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS) {
    contributionRegistry.registerPoint(point);
  }
  const codecRegistry = createCodecRegistry();
  const registries: PluginHostSyncRegistries = {
    codec: createUnavailableSyncRegistries().codec,
    createCodecScope: (pluginId) => codecRegistry.createScope(pluginId),
    dataType: createDataTypeRegistry(),
    addressTransform: createAddressTransformRegistry(),
    addressAlias: createAddressAliasRegistry(),
  };
  const registry = new PluginRegistry({
    contributionRegistry,
    syncRegistries: registries,
  });
  const result = registry.register(pluginEntry.manifest, {
    source: "installed",
    runtime: runtimeFromLocalEntry(pluginEntry),
    resources: extensionResources("export const manifest = {};"),
    executionMode: "same-process",
    // Simulate host consent explicitly; manifest declarations alone grant no access.
    approvedPermissions: [],
  });
  return { registry, contributionRegistry, codecRegistry, result };
}

describe("Memobus Register Non-contiguous R/W 插件（单文件手动安装）", () => {
  it("单文件 entry 导出 manifest（apiVersion 跟随 PLUGIN_API_VERSION）", () => {
    expect(pluginEntry.manifest.id).toBe(YASKAWA_MEMOBUS_PLUGIN_ID);
    expect(pluginEntry.manifest.apiVersion).toBe(PLUGIN_API_VERSION);
    expect(pluginEntry.manifest.executionRequirements).toMatchObject({
      version: 0,
      requiredExecution: "same-process",
    });
  });

  it("装配：installed + same-process，activate 把 MemobusCodec 注册进会话 CodecRegistry", () => {
    const { registry, codecRegistry, result } = makeHarness();
    expect(result.ok).toBe(true);
    expect(registry.list().map((m) => m.id)).toContain(
      YASKAWA_MEMOBUS_PLUGIN_ID,
    );
    expect(registry.getSource(YASKAWA_MEMOBUS_PLUGIN_ID)).toBe("installed");
    expect(registry.getExecutionMode(YASKAWA_MEMOBUS_PLUGIN_ID)).toBe(
      "same-process",
    );
    expect(codecRegistry.list()).toEqual([YASKAWA_MEMOBUS_PROTOCOL_ID]);
    expect(codecRegistry.get(YASKAWA_MEMOBUS_PROTOCOL_ID)?.protocolId).toBe(
      YASKAWA_MEMOBUS_PROTOCOL_ID,
    );
    expect(registry.getLifecycleState(YASKAWA_MEMOBUS_PLUGIN_ID)).toBe(
      "active",
    );
  });

  it("声明式贡献被聚合：tableTypes / protocols / documentation", () => {
    const { contributionRegistry } = makeHarness();

    const tableTypes = contributionRegistry.getContributions<{
      id: string;
      protocolId: string;
    }>("tableTypes");
    expect(tableTypes).toHaveLength(1);
    expect(tableTypes[0]?.payload.protocolId).toBe(YASKAWA_MEMOBUS_PROTOCOL_ID);

    const protocolExtensions = contributionRegistry.getContributions<{
      protocolId: string;
    }>("protocols");
    expect(protocolExtensions).toHaveLength(1);
    expect(protocolExtensions[0]?.payload.protocolId).toBe(
      YASKAWA_MEMOBUS_PROTOCOL_ID,
    );

    expect(contributionRegistry.getContributions("menus")).toEqual([]);
    expect(contributionRegistry.getContributions("commands")).toEqual([]);

    // 寄存器手册：documentation 贡献点含 markdown。
    const docs = contributionRegistry.getContributions<{
      id: string;
      titleKey: string;
      markdown: string;
    }>("documentation");
    expect(docs).toHaveLength(1);
    expect(docs[0]?.payload.id).toBe("register-manual");
    expect(docs[0]?.payload.markdown.length).toBeGreaterThan(50);
  });

  it("禁用插件后贡献被过滤、生命周期 deactivated", () => {
    const { registry, contributionRegistry } = makeHarness();
    registry.setEnabled(YASKAWA_MEMOBUS_PLUGIN_ID, false);
    expect(contributionRegistry.getContributions("tableTypes")).toHaveLength(0);
    expect(registry.getLifecycleState(YASKAWA_MEMOBUS_PLUGIN_ID)).toBe(
      "deactivated",
    );
  });
});
