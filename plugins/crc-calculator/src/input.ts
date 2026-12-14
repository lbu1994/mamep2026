import { CalculatorError } from "./i18n";
import { decodeToolBytes } from "@mamep2026/plugin-api/sdk";

/** Encode exact characters without adding a BOM or replacing unrepresentable characters. */
export function encodeText(text: string, encoding: string): Uint8Array {
  const points = Array.from(text, (character) => character.codePointAt(0) ?? 0);
  if (points.some((point) => point >= 0xd800 && point <= 0xdfff))
    throw new CalculatorError(
      "Text contains an unpaired surrogate.",
      "文本含有不完整的 Unicode 代理对。",
    );
  if (encoding === "utf8") return new TextEncoder().encode(text);
  if (encoding === "ascii" || encoding === "latin1") {
    const maximum = encoding === "ascii" ? 127 : 255;
    if (points.some((point) => point > maximum))
      throw new CalculatorError(
        `Text contains characters outside ${encoding}.`,
        `文本包含 ${encoding} 无法表示的字符。`,
      );
    return Uint8Array.from(points);
  }
  if (!["utf16le", "utf16be", "utf32le", "utf32be"].includes(encoding))
    throw new CalculatorError("Unknown text encoding.", "无法识别文本编码。");
  const little = encoding.endsWith("le");
  const wide = encoding.startsWith("utf32");
  const bytes = new Uint8Array(wide ? points.length * 4 : text.length * 2);
  const view = new DataView(bytes.buffer);
  if (wide)
    points.forEach((point, index) => view.setUint32(index * 4, point, little));
  else
    for (let index = 0; index < text.length; index++)
      view.setUint16(index * 2, text.charCodeAt(index), little);
  return bytes;
}
export function parseInput(
  text: string,
  format: string,
  encoding: string,
): Uint8Array {
  if (format === "text") return encodeText(text, encoding);
  const compact = text.replace(/\s/g, "");
  if (format === "base64") {
    try {
      return decodeToolBytes(compact);
    } catch {
      throw new CalculatorError(
        "Invalid Base64 input or padding.",
        "Base64 输入或填充位无效。",
      );
    }
  }
  if (format !== "hex")
    throw new CalculatorError("Unknown input format.", "无法识别输入格式。");
  if (compact.length % 2 !== 0 || /[^\da-fA-F]/.test(compact))
    throw new CalculatorError(
      "HEX requires complete byte pairs without a 0x prefix.",
      "HEX 输入须每两位组成一个字节，请去掉 0x 前缀。",
    );
  return Uint8Array.from(compact.match(/../g) ?? [], (byte) =>
    Number.parseInt(byte, 16),
  );
}
