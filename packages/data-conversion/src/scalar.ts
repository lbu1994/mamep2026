import {
  createMamepError,
  fail,
  ok,
  scalarWidth,
  type Result,
} from "@mamep2026/domain";

function invalid(detail: string) {
  return fail(
    createMamepError({
      code: "DATA_INVALID_NUMBER",
      category: "validation",
      userMessageKey: "errors.dataInvalidNumber",
      technicalMessage: detail,
    }),
  );
}

export function scalarByteMask(address: number): number {
  return address % 2 === 0 ? 0xff00 : 0x00ff;
}

/** Words and bytes are both most-significant first. Keep integers exact throughout. */
export function formatScalar(
  words: readonly number[],
  type: string,
  address: number,
): Result<string> {
  const width = scalarWidth(type);
  if (
    !width ||
    words.length !== Math.ceil(width / 16) ||
    words.some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff)
  )
    return invalid("Invalid scalar word sequence");
  const view = new DataView(new ArrayBuffer(words.length * 2));
  words.forEach((word, index) => view.setUint16(index * 2, word));
  if (type.startsWith("be:float")) {
    const value = width === 32 ? view.getFloat32(0) : view.getFloat64(0);
    return ok(Object.is(value, -0) ? "-0" : String(value));
  }
  const value =
    width === 8
      ? BigInt(view.getUint8(address % 2))
      : words.reduce((bits, word) => (bits << 16n) | BigInt(word), 0n);
  if (type.startsWith("be:int"))
    return ok(BigInt.asIntN(width, value).toString());
  if (type.startsWith("be:hex"))
    return ok(
      value
        .toString(16)
        .toUpperCase()
        .padStart(width / 4, "0"),
    );
  if (type.startsWith("be:bin"))
    return ok(value.toString(2).padStart(width, "0"));
  return ok(value.toString());
}

/** For a partial word only the selected lane is significant. The session obtains the sibling at write time. */
export function parseScalar(
  text: string,
  type: string,
  address: number,
): Result<number[]> {
  const width = scalarWidth(type);
  const input = text.trim();
  if (!width || !input) return invalid("Expected a scalar value");
  const view = new DataView(new ArrayBuffer(Math.ceil(width / 16) * 2));
  if (type.startsWith("be:float")) {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input))
      return invalid("Expected a decimal floating point value");
    const value = Number(input);
    if (!Number.isFinite(width === 32 ? Math.fround(value) : value))
      return invalid("Floating point value out of range");
    if (width === 32) view.setFloat32(0, value);
    else view.setFloat64(0, value);
  } else {
    const hex = type.startsWith("be:hex");
    const bin = type.startsWith("be:bin");
    const signed = type.startsWith("be:int");
    const valid = hex ? /^[0-9a-f]+$/i : bin ? /^[01]+$/ : /^[+-]?\d+$/;
    if (!valid.test(input) || input.length > 65)
      return invalid("Invalid scalar integer");
    const value = BigInt((hex ? "0x" : bin ? "0b" : "") + input);
    if (
      (signed ? BigInt.asIntN(width, value) : BigInt.asUintN(width, value)) !==
      value
    )
      return invalid("Scalar integer out of range");
    if (width === 8) view.setUint8(address % 2, Number(value));
    else {
      let bits = BigInt.asUintN(width, value);
      for (let offset = view.byteLength - 2; offset >= 0; offset -= 2) {
        view.setUint16(offset, Number(bits & 0xffffn));
        bits >>= 16n;
      }
    }
  }
  return ok(
    Array.from({ length: view.byteLength / 2 }, (_, i) =>
      view.getUint16(i * 2),
    ),
  );
}
