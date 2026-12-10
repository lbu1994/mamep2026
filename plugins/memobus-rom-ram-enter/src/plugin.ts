/**
 * MEMOBUS ROM/RAM Enter 插件（**用户手动安装**的单文件插件）。
 * 只提供 Enter ROM / Enter RAM 两个表格工具栏动作：向 0900H / 0910H 写 0。
 * 写入经 PluginCommunicationApi 进入统一调度器和日志；厂商地址只属于本插件。
 *
 * 与 `yaskawa-memobus-non-contiguous-rw` 插件的关系：本插件只声明工具栏动作，
 * 目标表同时包含核心保持寄存器表和该插件的 MEMOBUS 表。要使用 MEMOBUS 表，
 * 需要另行安装协议插件；核心保持寄存器表可单独使用本插件。
 */
import {
  PLUGIN_API_VERSION,
  type PluginContext,
  type PluginManifest,
} from "@mamep2026/plugin-api";

export const MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID = "memobus_rom_ram_enter";

/** Enter 确定指令寄存器（安川 GA500 手册）：0900H=EEPROM+RAM，0910H=仅 RAM；写入值 0 触发。 */
export const MEMOBUS_COMMAND_REGISTER: Readonly<Record<string, number>> = {
  "memobus.enter-rom": 0x0900,
  "memobus.enter-ram": 0x0910,
};

/**
 * 适用表：核心保持寄存器表，以及 `yaskawa-memobus-non-contiguous-rw` 插件表。
 * 表类型 ID 是持久兼容标识，两处改名需同步。
 */
const targetTableTypes = [
  "holding-register",
  "yaskawa-memobus-non-contiguous-rw:holding-register",
];

export const manifest: PluginManifest = {
  id: MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID,
  name: "Memobus ROM/RAM Enter",
  version: "0.0.0",
  apiVersion: PLUGIN_API_VERSION,
  executionRequirements: {
    version: 0,
    requiredExecution: "same-process",
    reason: "Runs the toolbar action handler in the local plugin runtime.",
  },
  description:
    "Writes the MEMOBUS Enter ROM/RAM command registers (0900H/0910H).",
  author: "Mamep2026 Team",
  license: "MIT",
  platform: { web: true, node: true },
  translations: {
    "en-US": {
      enterRom: "Enter ROM",
      enterRam: "Enter RAM",
    },
    "zh-CN": {
      enterRom: "Enter ROM",
      enterRam: "Enter RAM",
    },
  },
  requiredCapabilities: [],
  permissions: ["communication", "device-write", "ui-contribution"],
  contributes: {
    toolbarAction: [
      {
        id: "memobus.enter-rom",
        titleKey: `plugin-${MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID}:enterRom`,
        icon: "SaveOutlined",
        scope: "table-toolbar",
        placement: "toolbar",
        targetTableTypes,
        requiresConfirm: false,
      },
      {
        id: "memobus.enter-ram",
        titleKey: `plugin-${MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID}:enterRam`,
        icon: "SaveOutlined",
        scope: "table-toolbar",
        placement: "toolbar",
        targetTableTypes,
        requiresConfirm: false,
      },
    ],
    command: [
      {
        id: "memobus.enter-rom",
        titleKey: `plugin-${MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID}:enterRom`,
      },
      {
        id: "memobus.enter-ram",
        titleKey: `plugin-${MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID}:enterRam`,
      },
    ],
  },
};

/** 本插件没有同步注册面；构建脚本和本地运行时仍要求导出 `activate`。 */
export function activate(): void {}

/** Enter ROM/RAM 确定指令：写 0，不回读、不触发轮询刷新。 */
export function handleToolbarAction(actionId: string, ctx: PluginContext) {
  const address = MEMOBUS_COMMAND_REGISTER[actionId];
  if (address === undefined) {
    return;
  }
  return ctx.communication.writeRegisters({ address, values: [0] });
}
