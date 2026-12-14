import type { ToolControl, ToolDefinition } from "@mamep2026/plugin-api/sdk";
import { PRESETS } from "./presets";
import { messages, title } from "./i18n";

const option = (value: string, en: string, zh = en) => ({
  value,
  title: title(en, zh),
});
const customOnly = { field: "algorithm", equals: "custom" };
const inputTitle = title("Input data", "输入数据");
const fileMode = { field: "format", equals: "file" };
const textMode = { ...fileMode, negate: true as const };

function output(
  id: string,
  name: ReturnType<typeof title>,
  prominent = false,
): ToolControl {
  return {
    type: "output",
    id,
    title: name,
    prominent,
    copy: {
      title: messages.copy,
      copied: messages.copied,
      failed: messages.copyFailed,
      accessibleTitle: title("Copy " + name["en-US"], "复制 " + name["zh-CN"]),
      copiedAccessibleTitle: title(
        "Copied " + name["en-US"],
        "已复制 " + name["zh-CN"],
      ),
    },
  };
}
export const calculator: ToolDefinition = {
  mode:"form",
  version: 0,
  id: "calculator",
  title: title("CRC Calculator", "CRC 计算器"),
  fields: [
    {
      id: "format",
      title: title("Input format", "输入格式"),
      type: "select",
      initial: "hex",
      options: [
        option("hex", "HEX"),
        option("text", "Text", "文本"),
        option("base64", "Base64"),
        option("file", "File", "文件"),
      ],
    },
    {
      id: "encoding",
      title: title("Character encoding", "字符编码"),
      type: "select",
      initial: "utf8",
      enabledWhen: { field: "format", equals: "text" },
      options: [
        option("utf8", "UTF-8"),
        option("ascii", "ASCII"),
        option("utf16le", "UTF-16LE"),
        option("utf16be", "UTF-16BE"),
        option("utf32le", "UTF-32LE"),
        option("utf32be", "UTF-32BE"),
        option("latin1", "Latin-1"),
      ],
    },
    {
      id: "algorithm",
      title: title("Algorithm", "算法"),
      type: "select",
      initial: "crc16-modbus",
      options: [
        ...PRESETS.map((preset) => option(preset.id, preset.name)),
        option("custom", "Custom", "自定义"),
      ],
    },
    {
      id: "width",
      title: title("Width (bits)", "宽度（位）"),
      type: "select",
      initial: "16",
      enabledWhen: customOnly,
      options: [8, 16, 24, 32, 64].map((width) =>
        option(String(width), String(width)),
      ),
    },
    {
      id: "poly",
      title: title("POLY (HEX)"),
      type: "text",
      initial: "8005",
      enabledWhen: customOnly,
    },
    {
      id: "init",
      title: title("INIT (HEX)"),
      type: "text",
      initial: "FFFF",
      enabledWhen: customOnly,
    },
    {
      id: "xorout",
      title: title("XOROUT (HEX)"),
      type: "text",
      initial: "0000",
      enabledWhen: customOnly,
    },
    {
      id: "refin",
      title: title("Reflect input (REFIN)", "输入位反转（REFIN）"),
      type: "boolean",
      initial: true,
      enabledWhen: customOnly,
    },
    {
      id: "refout",
      title: title("Reflect output (REFOUT)", "输出位反转（REFOUT）"),
      type: "boolean",
      initial: true,
      enabledWhen: customOnly,
    },
  ],
  sections: [
    {
      id: "input",
      title: inputTitle,
      accessibleTitle: messages.inputSection,
      captions: [
        { title: messages.fileLimit, visibleWhen: fileMode },
        { title: messages.textLimit, visibleWhen: textMode },
      ],
      controls: [
        { type: "fields", items: [{ field: "format" }, { field: "encoding" }] },
        {
          type: "textInput",
          title: inputTitle,
          tooLarge: messages.textTooLarge,
          visibleWhen: textMode,
        },
        {
          type: "fileInput",
          title: messages.chooseFile,
          prompt: messages.dropFile,
          sizeLabel: messages.fileSize,
          unavailable: messages.fileUnavailable,
          visibleWhen: fileMode,
        },
        {
          type: "actions",
          buttons: [
            {
              title: messages.calculate,
              style: "primary",
              visibleWhen: textMode,
              action: {
                type: "run",
                id: "calculate",
                input: { type: "text", tooLarge: messages.textTooLarge },
              },
            },
            {
              title: messages.calculate,
              style: "primary",
              visibleWhen: fileMode,
              action: {
                type: "run",
                id: "calculate",
                input: { type: "file", missing: messages.selectFile },
              },
            },
            {
              title: messages.cancel,
              action: { type: "cancel" },
              visibleWhen: { phase: "running" },
            },
            {
              title: messages.clear,
              style: "text",
              action: { type: "clearInput" },
            },
          ],
        },
        { type: "progress", visibleWhen: { phase: "running" } },
        { type: "error" },
      ],
    },
    {
      id: "parameters",
      title: messages.parameters,
      side: true,
      controls: [
        {
          type: "fields",
          readOnlyWhenLocked: true,
          booleanLabels: { on: messages.on, off: messages.off },
          items: [
            { field: "algorithm", wide: true },
            ...["width", "poly", "init", "xorout", "refin", "refout"].map(
              (field) => ({ field }),
            ),
          ],
        },
        { type: "details" },
      ],
    },
    {
      id: "results",
      title: messages.results,
      captions: [
        {
          title: messages.awaitingInput,
          visibleWhen: { phase: "idle" },
          announce: true,
        },
        {
          title: messages.calculating,
          visibleWhen: { phase: "running" },
          announce: true,
        },
        {
          title: messages.resultReady,
          visibleWhen: { phase: "complete" },
          announce: true,
        },
      ],
      controls: [
        output("hex", title("HEX"), true),
        output("binary", title("BIN")),
        output(
          "base64",
          title("Base64 (big-endian bytes)", "Base64（大端字节）"),
        ),
      ],
    },
  ],
};
