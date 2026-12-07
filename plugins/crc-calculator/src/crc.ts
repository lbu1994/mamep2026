import { CalculatorError } from "./i18n";
/** Parameters use the normal polynomial with the leading width bit omitted. */
export interface CrcParameters {
  width: number;
  poly: bigint;
  init: bigint;
  xorout: bigint;
  refin: boolean;
  refout: boolean;
}

/** Reflect exactly width bits, including leading zero bits. */
export function reflect(value: bigint, width: number): bigint {
  let reflected = 0n;
  for (let bit = 0; bit < width; bit++) {
    reflected = (reflected << 1n) | (value & 1n);
    value >>= 1n;
  }
  return reflected;
}
const reversedBytes = Uint8Array.from({ length: 256 }, (_, value) =>
  Number(reflect(BigInt(value), 8)),
);

/** Incremental CRC accumulator. Each instance owns only one table and register. */
export class Crc {
  private readonly table: bigint[];
  private readonly mask: bigint;
  private readonly shift: bigint;
  private value: bigint;
  private readonly numberTable: Uint32Array | null;
  private numberValue: number;
  private readonly parameters: CrcParameters;
  constructor(parameters: CrcParameters) {
    this.parameters = parameters;
    const { width, poly, init, xorout } = parameters;
    if (![8, 16, 24, 32, 64].includes(width))
      throw new CalculatorError(
        "Width must be 8, 16, 24, 32 or 64.",
        "位宽必须为 8、16、24、32 或 64。",
      );
    this.mask = (1n << BigInt(width)) - 1n;
    if (
      poly <= 0n ||
      poly > this.mask ||
      init < 0n ||
      init > this.mask ||
      xorout < 0n ||
      xorout > this.mask
    )
      throw new CalculatorError(
        "CRC parameters exceed the selected width or POLY is zero.",
        "CRC 参数超出所选位宽，或 POLY 为零。",
      );
    this.shift = BigInt(width - 8);
    this.value = init;
    this.numberValue = Number(init);
    const top = 1n << BigInt(width - 1);
    this.table = Array.from({ length: 256 }, (_, byte) => {
      let value = BigInt(byte) << this.shift;
      for (let bit = 0; bit < 8; bit++)
        value =
          ((value << 1n) ^ ((value & top) !== 0n ? poly : 0n)) & this.mask;
      return value;
    });
    this.numberTable =
      width <= 32 ? Uint32Array.from(this.table, Number) : null;
  }
  update(bytes: Uint8Array): void {
    // Number bit operations cover up to 32 bits; unsigned shifts retain bit 31.
    if (this.numberTable !== null) {
      const shift = this.parameters.width - 8;
      const mask = Number(this.mask);
      for (const byte of bytes) {
        const input = this.parameters.refin ? (reversedBytes[byte] ?? 0) : byte;
        const index = ((this.numberValue >>> shift) ^ input) & 255;
        this.numberValue =
          (((this.numberValue << 8) ^ (this.numberTable[index] ?? 0)) &
            mask) >>>
          0;
      }
      this.value = BigInt(this.numberValue);
      return;
    }
    for (const byte of bytes) {
      const input = this.parameters.refin ? (reversedBytes[byte] ?? 0) : byte;
      const index = Number((this.value >> this.shift) ^ BigInt(input)) & 255;
      this.value = ((this.value << 8n) ^ (this.table[index] ?? 0n)) & this.mask;
    }
  }
  finish(): bigint {
    return (
      ((this.parameters.refout
        ? reflect(this.value, this.parameters.width)
        : this.value) ^
        this.parameters.xorout) &
      this.mask
    );
  }
}

export function polynomialFormula(parameters: CrcParameters): string {
  const terms = [`x^${parameters.width}`];
  for (let bit = parameters.width - 1; bit >= 0; bit--) {
    if ((parameters.poly & (1n << BigInt(bit))) !== 0n)
      terms.push(bit === 0 ? "1" : bit === 1 ? "x" : `x^${bit}`);
  }
  return terms.join(" + ");
}
