import {
  PLUGIN_API_VERSION,
  TOOL_LIMITS,
  decodeToolBytes,
  encodeToolBytes,
  toolRequestSchema,
  type PluginManifest,
  type ToolDefinition,
  type ToolValues,
  type ToolReply,
  type ToolRequest,
} from "@mamep2026/plugin-api";
import { Crc, polynomialFormula, type CrcParameters } from "./crc";
import { PRESETS } from "./presets";
import { parseInput } from "./input";

const title = (en: string, zh = en) => ({ "en-US": en, "zh-CN": zh });
const option = (value: string, en: string, zh = en) => ({
  value,
  title: title(en, zh),
});
const customOnly = { field: "algorithm", equals: "custom" };
export const calculator: ToolDefinition = {
  version: 1,
  id: "calculator",
  title: title("CRC Calculator", "CRC 计算器"),
  input: {
    title: title("Input data", "输入数据"),
    formatField: "format",
    fileValue: "file",
  },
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
  outputs: [
    { id: "hex", title: title("HEX") },
    { id: "binary", title: title("BIN") },
    {
      id: "base64",
      title: title("Base64 (big-endian bytes)", "Base64（大端字节）"),
    },
  ],
};
export const manifest: PluginManifest = {
  id: "crc-calculator",
  name: "CRC Calculator",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  description:
    "Calculate CRC checksums locally from text, HEX, Base64 or files.",
  author: "Mamep2026 Team",
  platform: { web: true, node: false },
  entry: { web: "plugin.js" },
  executionRequirements: { version: 1, requiredExecution: "isolated" },
  requiredCapabilities: [],
  permissions: ["ui-contribution", "file-read"],
  contributes: { tools: [calculator] },
};

/** Activation does not read files, calculate or contact a device. */
export function activate(): void {
  session = null;
}
export function deactivate(): void {
  session = null;
}
type Session = {
  id: string;
  source: "text" | "file";
  values: ToolValues;
  crc: Crc;
  width: number;
  bytes: number;
  text: Uint8Array[];
};
let session: Session | null = null;

function parameters(values: ToolValues): CrcParameters {
  if (values.algorithm !== "custom") {
    const preset = PRESETS.find(
      (candidate) => candidate.id === values.algorithm,
    );
    if (preset === undefined) throw new Error("Select a valid CRC algorithm.");
    return preset;
  }
  const width = Number(values.width);
  const hex = (key: string) => {
    const value = values[key];
    if (
      typeof value !== "string" ||
      !/^[\da-fA-F]+$/.test(value) ||
      value.length > width / 4
    )
      throw new Error(
        `${key.toUpperCase()} must be a HEX value within the selected width.`,
      );
    return BigInt(`0x${value}`);
  };
  if (typeof values.refin !== "boolean" || typeof values.refout !== "boolean")
    throw new Error("REFIN and REFOUT must be boolean values.");
  const result = {
    width,
    poly: hex("poly"),
    init: hex("init"),
    xorout: hex("xorout"),
    refin: values.refin,
    refout: values.refout,
  };
  new Crc(result);
  return result;
}
function configured(values: ToolValues): ToolReply {
  const parameter = parameters(values);
  if (values.algorithm === "custom")
    return { values, details: polynomialFormula(parameter) };
  const hex = (value: bigint) =>
    value
      .toString(16)
      .toUpperCase()
      .padStart(parameter.width / 4, "0");
  return {
    values: {
      ...values,
      width: String(parameter.width),
      poly: hex(parameter.poly),
      init: hex(parameter.init),
      xorout: hex(parameter.xorout),
      refin: parameter.refin,
      refout: parameter.refout,
    },
    details: polynomialFormula(parameter),
  };
}

/** The host serializes chunks; a new session revokes the previous accumulator. */
export function handleToolRequest(input: ToolRequest): ToolReply {
  const request = toolRequestSchema.parse(input);
  if (request.toolId !== calculator.id) throw new Error("Unknown tool.");
  if (request.event === "change") return configured(request.values ?? {});
  if (request.event === "cancel") {
    if (session?.id === request.sessionId) session = null;
    return {};
  }
  if (request.event === "start") {
    session = null;
    const values = request.values ?? {};
    const parameter = parameters(values);
    if (request.source === undefined)
      throw new Error("Select an input source.");
    session = {
      id: request.sessionId,
      source: request.source,
      values,
      crc: new Crc(parameter),
      width: parameter.width,
      bytes: 0,
      text: [],
    };
    return {};
  }
  const current = session;
  if (current === null || current.id !== request.sessionId)
    throw new Error("Calculation is no longer active.");
  try {
    if (request.event === "chunk") {
      const bytes = decodeToolBytes(request.data ?? "");
      current.bytes += bytes.length;
      if (
        bytes.length > TOOL_LIMITS.chunkBytes ||
        current.bytes >
          (current.source === "file"
            ? TOOL_LIMITS.fileBytes
            : TOOL_LIMITS.textBytes)
      )
        throw new Error("Input exceeds the size limit.");
      if (current.source === "file") current.crc.update(bytes);
      else current.text.push(bytes);
      return {};
    }
    if (current.source === "text") {
      const bytes = new Uint8Array(current.bytes);
      let offset = 0;
      for (const chunk of current.text) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const text = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes);
      current.crc.update(
        parseInput(
          text,
          String(current.values.format),
          String(current.values.encoding),
        ),
      );
    }
    const value = current.crc.finish();
    const hex = value
      .toString(16)
      .toUpperCase()
      .padStart(current.width / 4, "0");
    const bytes = Uint8Array.from(hex.match(/../g) ?? [], (byte) =>
      Number.parseInt(byte, 16),
    );
    session = null;
    return {
      outputs: {
        hex,
        binary: value.toString(2).padStart(current.width, "0"),
        base64: encodeToolBytes(bytes),
      },
    };
  } catch (error) {
    session = null;
    throw error;
  }
}
