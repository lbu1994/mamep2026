import { describe, expect, expectTypeOf, it } from "vitest";
import * as sdk from "../sdk";
import {
  BUILTIN_CONTRIBUTION_POINT_IDS,
  PLUGIN_STORE_SCHEMA_VERSION,
  storedPluginSchema,
  pluginPackageSchema,
  contributionSchemas,
} from "../host";
import { createTestRegistry } from "../testing";

const manifest = sdk.definePlugin({
  id: "sample",
  name: "Sample",
  version: "2.3.4",
  apiVersion: "0.0",
  description: "",
  requiredCapabilities: [],
  platform: { web: true, node: false },
  permissions: ["communication"],
  contributes: {
    commands: [
      { id: "check", scope: "device", operation: "read", titleKey: "check" },
    ],
    menus: [{ command: "check", location: "table.communication-menu" }],
  },
});
const names = [
  "addressTransforms",
  "commands",
  "dataTypes",
  "deviceDescriptions",
  "documentation",
  "keybindings",
  "menus",
  "pages",
  "panels",
  "protocols",
  "settingsPages",
  "simulationGenerators",
  "tableTypes",
  "themes",
] as const;

describe("公开插件契约", () => {
  it("固定 SDK 导出、贡献点名称与上下文边界", () => {
    expect([...BUILTIN_CONTRIBUTION_POINT_IDS].sort()).toEqual(names);
    expect(Object.keys(sdk).sort()).toEqual([
      "PLUGIN_API_VERSION",
      "TOOL_LIMITS",
      "decodeToolBytes",
      "definePlugin",
      "devicePduSchema",
      "encodeToolBytes",
      "isPageThemeSnapshot",
    ]);
    expectTypeOf<keyof sdk.PluginContributions>().toEqualTypeOf<
      (typeof names)[number]
    >();
    expectTypeOf<keyof sdk.PluginContext>().toEqualTypeOf<
      "pluginId" | "communication"
    >();
    expectTypeOf<keyof sdk.SyncContributionContext>().toEqualTypeOf<
      "pluginId" | "communication" | "registries"
    >();
    expectTypeOf<keyof sdk.CommandContext>().toEqualTypeOf<
      "pluginId" | "communication"
    >();
    expectTypeOf<sdk.PageContribution["retention"]>().toEqualTypeOf<
      "keep-alive" | "dispose-on-hide"
    >();
    expectTypeOf<sdk.PluginManifest["apiVersion"]>().toEqualTypeOf<"0.0">();
    for (const schema of Object.values(contributionSchemas)) {
      expect(schema.safeParse([]).success).toBe(true);
      expect(schema.safeParse({}).success).toBe(false);
    }
  });
  it("安装与恢复均拒绝旧声明、非法 ID 和未实现的表扩展", () => {
    expect(PLUGIN_STORE_SCHEMA_VERSION).toBe(0);
    expect(sdk.PLUGIN_API_VERSION).toBe("0.0");
    const pack = { format: "mamep-plugin", schemaVersion: 0, manifest };
    expect(pluginPackageSchema.parse(pack).manifest.version).toBe("2.3.4");
    expect(
      storedPluginSchema.safeParse({ manifest, enabled: true }).success,
    ).toBe(true);
    const table = {
      id: "sheet",
      protocolId: "wire",
      titleKey: "t",
      definitionMode: "value",
    };
    for (const invalid of [
      ...["Bad", "1test", "a.b", "a:b", "a".repeat(81)].map((id) => ({
        ...manifest,
        id,
      })),
      { ...manifest, apiVersion: "0.1" },
      ...[
        { tableType: table },
        { tableTypes: table },
        { tableTypes: [{ ...table, columns: [] }] },
        { tableTypes: [{ ...table, rowActions: [] }] },
        { tableTypes: [{ id: "sheet", protocolId: "wire", titleKey: "t" }] },
        { tableTypes: [{ ...table, definitionMode: "unknown" }] },
        { tableTypes: [table, table] },
      ].map((contributes) => ({ ...manifest, contributes })),
    ]) {
      expect(
        pluginPackageSchema.safeParse({ ...pack, manifest: invalid }).success,
      ).toBe(false);
      expect(
        storedPluginSchema.safeParse({ manifest: invalid, enabled: true })
          .success,
      ).toBe(false);
    }
  });
  it("读取命令无法借用已获批准的写权限", async () => {
    const registry = createTestRegistry();
    registry.register(
      { ...manifest, permissions: ["communication", "device-write"] },
      {
        approvedPermissions: ["communication", "device-write"],
        runtime: {
          activate() {},
          executeCommand(_id, ctx) {
            return ctx.communication.writeRegisters({
              address: 0,
              values: [0],
            });
          },
        },
      },
    );
    expect(registry.canExecuteCommand("sample", "check")).toBe(true);
    expect(await registry.executeCommand("sample", "check")).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_PERMISSION_DENIED" },
    });
    await registry.dispose();
  });
});
