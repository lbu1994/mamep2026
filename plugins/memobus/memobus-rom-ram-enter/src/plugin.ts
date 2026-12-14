/**
 * MEMOBUS ROM/RAM Enter 插件（**用户手动安装**的单文件插件）。
 * 只提供 Enter ROM / Enter RAM 两个表格工具栏动作：向 0900H / 0910H 写 0。
 * 写入经 PluginCommunicationApi 进入统一调度器和日志；厂商地址只属于本插件。
 *
 * 两个动作不声明目标表，因此适用于所有表类型。动作属于设备级命令：
 * 宿主按当前连接的标准 Modbus 路由执行（RTU FC10 / TCP MBAP+FC10），
 * 不受当前表类型 codec、表级地址变换或表可写性影响。
 * 协议插件仍负责提供各自的表类型。
 */
import {
  PLUGIN_API_VERSION,
  type CommandContext,
  definePlugin,
} from "@mamep2026/plugin-api/sdk";

export const MEMOBUS_ROM_RAM_ENTER_PLUGIN_ID = "memobus-rom-ram-enter";

/** Enter 确定指令寄存器（安川 GA500 手册）：0900H=EEPROM+RAM，0910H=仅 RAM；写入值 0 触发。 */
export const MEMOBUS_COMMAND_REGISTER: Readonly<Record<string, number>> = {
  "enter-rom": 0x0900,
  "enter-ram": 0x0910,
};

export const manifest = definePlugin({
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
    commands: [
      {
        id: "enter-rom",
        titleKey: "enterRom",
        scope: "device",
        operation: "write",
      },
      {
        id: "enter-ram",
        titleKey: "enterRam",
        scope: "device",
        operation: "write",
      },
    ],
    menus: [
      { command: "enter-rom", location: "table.toolbar", icon: "SaveOutlined" },
      { command: "enter-ram", location: "table.toolbar", icon: "SaveOutlined" },
    ],
  },
});

/** 本插件没有同步注册面；构建脚本和本地运行时仍要求导出 `activate`。 */
export function activate(): void {}

/** Enter ROM/RAM 确定指令：写 0，不回读、不触发轮询刷新。 */
export function executeCommand(actionId: string, ctx: CommandContext) {
  const address = MEMOBUS_COMMAND_REGISTER[actionId];
  if (address === undefined) {
    return;
  }
  return ctx.communication.writeRegisters({ address, values: [0] });
}
