/**
 * 安川 MEMOBUS 插件（用户手动安装的单文件插件）。
 * manifest 声明式贡献 protocols / tableTypes / documentation；
 * 单文件 entry 导出 `manifest` + `activate(ctx)`，由平台侧同进程加载器加载
 * （安装时用户需在确认框中显式授权「同进程执行」）：
 * - `manifest.executionRequirements` 要求 same-process；
 * - `activate` 经 `ctx.registries.protocol.registerPdu` 注册 MemobusCodec，
 *   注册失败时抛出技术错误信息。
 * 厂商专用功能码 67/010D（非连续读）、67/010E（非连续写）的实现（含帧构造、
 * 响应解析与异常码处理）全部由 `MemobusCodec` 在本插件内完成，
 * 软件仅提供协议扩展注册接口。
 */
import {
  PLUGIN_API_VERSION,
  type SyncContributionContext,
  definePlugin,
} from "@mamep2026/plugin-api/sdk";
import { MemobusCodec } from "./memobus-codec";

export const YASKAWA_MEMOBUS_PLUGIN_ID = "memobus-reg-non-contiguous-rw";
export const YASKAWA_MEMOBUS_PROTOCOL_ID =
  "memobus-reg-non-contiguous-rw:standard";
/** 安川表类型（sheet.type）：<pluginId>:<tableTypeId>（tableTypeId 复用核心 holding-register）。 */
export const YASKAWA_MEMOBUS_TABLE_TYPE =
  "memobus-reg-non-contiguous-rw:holding-register";

export const yaskawaMemobusManifest = definePlugin({
  id: YASKAWA_MEMOBUS_PLUGIN_ID,
  name: "Memobus Register Non-contiguous R/W",
  version: "0.0.0",
  apiVersion: PLUGIN_API_VERSION,
  executionRequirements: {
    version: 0,
    requiredExecution: "same-process",
    reason: "Registers the synchronous MEMOBUS protocol codec.",
  },
  description:
    "Memobus Register Non-contiguous R/W (67H 010DH/010EH) example protocol extension plugin.",
  author: "Mamep2026 Team",
  license: "MIT",
  platform: { web: true, node: true },
  translations: {
    "en-US": {
      yaskawaTableTypeTitle: "Memobus registers · Non-Contiguous R/W",
      yaskawaMemobusTitle: "Memobus Register Non-contiguous R/W",
      yaskawaManualTitle: "Yaskawa MEMOBUS Register Manual",
    },
    "zh-CN": {
      yaskawaTableTypeTitle: "Memobus寄存器 · 非连续读写",
      yaskawaMemobusTitle: "Memobus Register Non-contiguous R/W",
      yaskawaManualTitle: "安川 MEMOBUS 寄存器手册",
    },
  },
  requiredCapabilities: [],
  permissions: ["ui-contribution"],
  contributes: {
    protocols: [
      {
        framing: "modbus-pdu",
        protocolId: "standard",
        titleKey: "plugin-memobus-reg-non-contiguous-rw:yaskawaMemobusTitle",
      },
    ],
    tableTypes: [
      {
        id: "holding-register",
        hiddenTypeOptions: ["bool"],
        protocolId: "standard",
        titleKey: "plugin-memobus-reg-non-contiguous-rw:yaskawaTableTypeTitle",
        definitionMode: "value",
      },
    ],
    // 寄存器手册：documentation 贡献点，Help 弹窗轻量渲染。
    documentation: [
      {
        id: "register-manual",
        titleKey: "plugin-memobus-reg-non-contiguous-rw:yaskawaManualTitle",
        markdown: [
          "# Yaskawa MEMOBUS 67H/010DH/010EH",
          "",
          "非连续读写：一次请求可读写任意不连续的保持寄存器（本表仍按连续行模型使用）。",
          "",
          "## 功能码",
          "",
          "- `67H 010DH`：非连续读（数量 1~120）",
          "- `67H 010EH`：非连续写（数量 1~60）",
          "",
          "## 读请求帧",
          "",
          "```",
          "从站 + 67H + 01H + 0DH + 个数(2) + 寄存器编号×N + CRC-16",
          "```",
          "",
          "## 写请求帧",
          "",
          "```",
          "从站 + 67H + 01H + 0EH + 个数(2) + 字节数(2) + (编号+数据)×N + CRC-16",
          "```",
          "",
          "## 异常响应",
          "",
          "从站 + `E7H` + 错误代码 + CRC-16。常见错误码：`02` 非法数据地址、`03` 数量超限（读 >120 / 写 >60）。",
          "",
          "## 说明",
          "",
          "本插件仅为协议扩展示例，寄存器地址分配请查阅对应驱动器的 MEMOBUS 手册。",
        ].join("\n"),
      },
    ],
  },
});

/**
 * 单文件 entry 导出：安装时同进程加载器 import 本模块，从 entry
 * 提取 manifest 并调用 `activate`。
 */
export const manifest = yaskawaMemobusManifest;

export function activate(ctx: SyncContributionContext): void {
  const protocol = ctx.registries.protocol.registerPdu(new MemobusCodec());
  if (!protocol.ok) throw new Error(protocol.error.technicalMessage);
}
