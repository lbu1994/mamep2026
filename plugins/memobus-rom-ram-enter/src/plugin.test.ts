import { describe, expect, it, vi } from "vitest";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PLUGIN_API_VERSION,
  PluginRegistry,
  createUnavailableSyncRegistries,
  runtimeFromLocalEntry,
  type PermissionId,
  type PluginCommunicationApi,
} from "@mamep2026/plugin-api";
import * as pluginEntry from "./plugin";
import { MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID } from "./plugin";

/**
 * 装配测试夹具：本插件没有同步注册面，使用不可用的同步注册表即可；
 * 通信面由测试注入，模拟宿主注入的 PluginCommunicationApi。
 */
function makeHarness(
  options: {
    communicationApiFactory?: (pluginId: string) => PluginCommunicationApi;
    approvedPermissions?: PermissionId[];
  } = {},
) {
  const contributionRegistry = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS) {
    contributionRegistry.registerPoint(point);
  }
  const registry = new PluginRegistry({
    contributionRegistry,
    syncRegistries: createUnavailableSyncRegistries(),
    ...(options.communicationApiFactory !== undefined
      ? { communicationApiFactory: options.communicationApiFactory }
      : {}),
  });
  const result = registry.register(pluginEntry.manifest, {
    source: "installed",
    runtime: runtimeFromLocalEntry(pluginEntry),
    entrySource: "export const manifest = {};",
    executionMode: "same-process",
    // 模拟宿主明确批准；manifest 声明本身不授予权限。
    approvedPermissions: options.approvedPermissions ?? [],
  });
  return { registry, contributionRegistry, result };
}

describe("Memobus ROM/RAM Enter 插件", () => {
  it("单文件 entry 导出 manifest（apiVersion 跟随 PLUGIN_API_VERSION）", () => {
    expect(pluginEntry.manifest.id).toBe(MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID);
    expect(pluginEntry.manifest.name).toBe("Memobus ROM/RAM Enter");
    expect(pluginEntry.manifest.apiVersion).toBe(PLUGIN_API_VERSION);
    expect(pluginEntry.manifest.executionRequirements).toMatchObject({
      version: 0,
      requiredExecution: "same-process",
    });
    expect(pluginEntry.manifest.permissions).toEqual([
      "communication",
      "device-write",
      "ui-contribution",
    ]);
  });

  it("声明式贡献被聚合：toolbarAction / command 使用新动作 ID", () => {
    const { contributionRegistry } = makeHarness();

    const toolbarActions =
      contributionRegistry.getContributions<
        Array<{
          id: string;
          targetTableType?: string;
          targetTableTypes?: string[];
        }>
      >("toolbarAction");
    expect(toolbarActions).toHaveLength(1);
    expect(toolbarActions[0]?.payload.map((action) => action.id)).toEqual([
      "memobus.enter-rom",
      "memobus.enter-ram",
    ]);
    for (const action of toolbarActions[0]?.payload ?? []) {
      expect(action.targetTableType).toBeUndefined();
      expect(action.targetTableTypes).toBeUndefined();
    }

    const commands =
      contributionRegistry.getContributions<Array<{ id: string }>>("command");
    expect(commands).toHaveLength(1);
    expect(commands[0]?.payload.map((command) => command.id)).toEqual([
      "memobus.enter-rom",
      "memobus.enter-ram",
    ]);
  });

  it("对所有表类型可用", () => {
    const { registry } = makeHarness();
    for (const sheetType of [
      "holding-register",
      "coil",
      "discrete-input",
      "input-register",
      "memobus-reg-non-contiguous-rw:holding-register",
      "memobus-new-reg-non-contiguous-rw:parameter-register",
      "custom-function-code:holding-register",
      "some-future-plugin:some-table",
    ]) {
      for (const actionId of ["memobus.enter-rom", "memobus.enter-ram"]) {
        expect(
          registry.canHandleToolbarAction(
            MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID,
            actionId,
            sheetType,
          ),
        ).toBe(true);
      }
    }
  });

  it("handleToolbarAction：enter-rom/enter-ram 经通信面写 0 到 0900H/0910H", async () => {
    const writes: Array<{ address: number; values: number[] }> = [];
    const communicationApiFactory = vi.fn(
      (_pluginId: string): PluginCommunicationApi => ({
        readRegisters: vi.fn(async () => ({ ok: true as const, value: [1] })),
        writeRegisters: vi.fn(
          async (req: { address: number; values: number[] }) => {
            writes.push(req);
            return { ok: true as const, value: undefined };
          },
        ),
      }),
    );
    const { registry } = makeHarness({
      communicationApiFactory,
      approvedPermissions: ["communication", "device-write"],
    });

    const rom = await registry.invokeToolbarAction(
      MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID,
      "memobus.enter-rom",
      { confirmed: false, sheetType: "coil" },
    );
    expect(rom.ok).toBe(true);
    expect(writes).toEqual([{ address: 0x0900, values: [0] }]);

    const ram = await registry.invokeToolbarAction(
      MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID,
      "memobus.enter-ram",
      { confirmed: false, sheetType: "input-register" },
    );
    expect(ram.ok).toBe(true);
    expect(writes[1]).toEqual({ address: 0x0910, values: [0] });

    registry.setEnabled(MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID, false);
    expect(
      (
        await registry.invokeToolbarAction(
          MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID,
          "memobus.enter-rom",
          { confirmed: false },
        )
      ).ok,
    ).toBe(false);
    expect(writes).toHaveLength(2);
    registry.unregister(MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID);
    expect(
      (
        await registry.invokeToolbarAction(
          MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID,
          "memobus.enter-ram",
          { confirmed: false },
        )
      ).ok,
    ).toBe(false);
    expect(writes).toHaveLength(2);
  });

  it.each([
    { approvedPermissions: [] },
    { approvedPermissions: ["communication"] },
    { approvedPermissions: ["device-write"] },
  ] satisfies { approvedPermissions: PermissionId[] }[])(
    "rejects ROM/RAM writes without both host-approved permissions: $approvedPermissions",
    async ({ approvedPermissions }) => {
      const writeRegisters = vi.fn(async () => ({
        ok: true as const,
        value: undefined,
      }));
      const { registry } = makeHarness({
        approvedPermissions,
        communicationApiFactory: () => ({
          readRegisters: vi.fn(async () => ({ ok: true as const, value: [1] })),
          writeRegisters,
        }),
      });
      for (const action of ["memobus.enter-rom", "memobus.enter-ram"]) {
        expect(
          await registry.invokeToolbarAction(
            MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID,
            action,
            { confirmed: false },
          ),
        ).toMatchObject({
          ok: false,
          error: { code: "PLUGIN_PERMISSION_DENIED" },
        });
      }
      expect(writeRegisters).not.toHaveBeenCalled();
    },
  );
});
