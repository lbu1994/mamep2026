import {
  PLUGIN_API_VERSION,
  TOOL_LIMITS,
  decodeToolBytes,
  encodeToolBytes,
  actionSchema,
  definePlugin,
  type Fields,
  type ViewUpdate,
  type Action,
} from "./model";
import { Crc, polynomialFormula, type CrcParameters } from "./crc";
import { PRESETS } from "./presets";
import { parseInput } from "./input";
import { CalculatorError } from "./i18n";
import { calculator } from "./view";
export { calculator };

export const manifest = definePlugin({
  id: "crc-calculator",
  name: "CRC Calculator",
  version: "0.0.0",
  apiVersion: PLUGIN_API_VERSION,
  description:
    "Calculate CRC checksums locally from text, HEX, Base64 or files.",
  author: "Mamep2026 Team",
  platform: { web: true, node: false },
  workers: [{ id: "runtime", entry: "worker.js" }],
  executionRequirements: { version: 0, requiredExecution: "isolated" },
  requiredCapabilities: [],
  permissions: ["storage", "ui-contribution", "file-read"],
  contributes: {
    pages: [
      {
        id: calculator.id,
        title: calculator.title,
        entry: "page.js",
        requiredCapabilities: ["isolated-worker"],
      },
    ],
  },
});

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
  values: Fields;
  crc: Crc;
  width: number;
  bytes: number;
  text: Uint8Array[];
};
let session: Session | null = null;

function parameters(values: Fields): CrcParameters {
  if (values.algorithm !== "custom") {
    const preset = PRESETS.find(
      (candidate) => candidate.id === values.algorithm,
    );
    if (preset === undefined)
      throw new CalculatorError(
        "Select a valid CRC algorithm.",
        "请选择有效的 CRC 算法。",
      );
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
      throw new CalculatorError(
        `${key.toUpperCase()} must be a HEX value within the selected width.`,
        `${key.toUpperCase()} 必须是所选位宽内的十六进制数。`,
      );
    return BigInt(`0x${value}`);
  };
  if (typeof values.refin !== "boolean" || typeof values.refout !== "boolean")
    throw new CalculatorError(
      "REFIN and REFOUT must be boolean values.",
      "REFIN 和 REFOUT 必须为布尔值。",
    );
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
function configured(values: Fields): ViewUpdate {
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
export function processAction(input: Action): ViewUpdate {
  const request = actionSchema.parse(input);
  try {
    return processRequest(request);
  } catch (error) {
    if (error instanceof CalculatorError) return { error: error.text };
    throw error;
  }
}

function processRequest(request: Action): ViewUpdate {
  if (request.viewId !== calculator.id)
    throw new CalculatorError("Unknown tool.", "工具不存在。");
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
      throw new CalculatorError("Select an input source.", "请选择输入来源。");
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
    throw new CalculatorError(
      "Calculation is no longer active.",
      "本次计算已结束，请重新计算。",
    );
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
        throw new CalculatorError(
          "Input exceeds the size limit.",
          "输入超过大小限制。",
        );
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
