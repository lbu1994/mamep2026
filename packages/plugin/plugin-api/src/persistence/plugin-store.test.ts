import { extensionResources } from "../resources/resources";
import { describe, expect, it } from "vitest";
import {
  createEmptyPluginStoreData,
  parsePluginStoreData,
  PLUGIN_STORE_SCHEMA_VERSION,
  pluginStoreDataSchema,
  salvagePluginStoreData,
} from "./plugin-store";

const validStoredPlugin = {
  manifest: {
    id: "valid-plugin",
    name: "Valid",
    version: "1.0.0",
    apiVersion: "0.0",
    description: "",
    platform: { web: true, node: true },
    requiredCapabilities: [],
    permissions: [],
    contributes: {},
  },
  enabled: true,
};

describe("plugin store v4（删除随包插件机制）", () => {
  it("当前版本（v4）严格校验：损坏数据 → PLUGIN_STORE_SCHEMA_INVALID", () => {
    const bad = parsePluginStoreData({ schemaVersion: 0, plugins: "oops" });
    expect(bad.ok).toBe(false);
    const badManifest = parsePluginStoreData({
      schemaVersion: 0,
      plugins: [{ manifest: { id: "x" }, enabled: true }],
    });
    expect(badManifest.ok).toBe(false);
    // 已删除的 seeded 字段（v3 遗留）不再参与校验：v4 数据带该键也不视为损坏。
    const withSeeded = parsePluginStoreData({
      schemaVersion: 0,
      plugins: [],
      seeded: true,
    });
    expect(withSeeded.ok).toBe(true);
  });

  it("v4 保留 entrySource 与 executionMode（重启重建执行面的依据）", () => {
    const result = parsePluginStoreData({
      schemaVersion: 0,
      plugins: [
        {
          manifest: {
            id: "installed-a",
            name: "A",
            version: "1.0.0",
            apiVersion: "0.0",
            description: "",
            platform: { web: true, node: true },
          },
          enabled: true,
          resources: extensionResources("export const manifest = {};"),
          executionMode: "same-process",
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.plugins[0]?.resources?.[0]?.content).toBe(
      "export const manifest = {};",
    );
    expect(result.value.plugins[0]?.executionMode).toBe("same-process");
  });

  it.each([1, 2, 3, 4, 5, 6, 7])(
    "rejects historical plugin store v%s",
    (schemaVersion) => {
      expect(
        parsePluginStoreData({ schemaVersion, plugins: [] }),
      ).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_SCHEMA_INVALID" },
      });
    },
  );

  it("v1 且 plugins 非数组 → 视为损坏（PLUGIN_STORE_SCHEMA_INVALID）", () => {
    const result = parsePluginStoreData({
      schemaVersion: 0,
      plugins: "oops",
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.code).toBe("PLUGIN_STORE_SCHEMA_INVALID");
  });

  it("非对象 → PLUGIN_STORE_SCHEMA_INVALID", () => {
    expect(parsePluginStoreData(null).ok).toBe(false);
    expect(parsePluginStoreData("nope").ok).toBe(false);
  });

  it("空 store 兜底 schemaVersion 4", () => {
    const empty = createEmptyPluginStoreData();
    expect(empty.schemaVersion).toBe(PLUGIN_STORE_SCHEMA_VERSION);
    expect(empty.plugins).toEqual([]);
    expect(pluginStoreDataSchema.safeParse(empty).success).toBe(true);
  });
});

describe("salvagePluginStoreData（逐条抢救）", () => {
  it("全部合法时返回原记录且没有不可用项", () => {
    const result = salvagePluginStoreData({
      schemaVersion: 0,
      plugins: [validStoredPlugin],
    });
    expect(result).not.toBeNull();
    expect(result?.unsupported).toEqual([]);
    expect(result?.data.plugins).toHaveLength(1);
    expect(result?.data.plugins[0]?.manifest.id).toBe("valid-plugin");
  });

  it("保留合法记录并标记损坏记录", () => {
    const result = salvagePluginStoreData({
      schemaVersion: 0,
      plugins: [
        validStoredPlugin,
        { manifest: { id: "broken" }, enabled: true },
        {
          manifest: {
            ...validStoredPlugin.manifest,
            id: "old-api",
            apiVersion: "9.9",
          },
          enabled: true,
        },
      ],
    });
    expect(result?.data.plugins.map((plugin) => plugin.manifest.id)).toEqual([
      "valid-plugin",
    ]);
    expect(result?.unsupported).toHaveLength(2);
    expect(result?.unsupported[0]).toMatchObject({
      pluginId: "broken",
      index: 1,
      errorCode: "PLUGIN_STORE_SCHEMA_INVALID",
    });
    expect(result?.unsupported[1]).toMatchObject({
      pluginId: "old-api",
      index: 2,
      errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
    });
  });

  it("记录整体不可读时 pluginId 为 null", () => {
    const result = salvagePluginStoreData({
      schemaVersion: 0,
      plugins: [null, "oops"],
    });
    expect(result?.unsupported.map((item) => item.pluginId)).toEqual([
      null,
      null,
    ]);
  });

  it.each([
    null,
    "nope",
    { schemaVersion: 1, plugins: [] },
    { schemaVersion: 0, plugins: "oops" },
  ])("顶层不可识别时返回 null：%j", (input) => {
    expect(salvagePluginStoreData(input)).toBeNull();
  });
});
