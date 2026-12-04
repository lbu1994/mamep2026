import { describe, expect, it } from "vitest";
import { Crc, type CrcParameters } from "../../src/crc";
import { PRESETS } from "../../src/presets";
import { encodeText, parseInput } from "../../src/input";

// Published check values, independent of the runtime's preset check field.
const checks = [
  "F4",
  "A1",
  "D0",
  "A1",
  "BB3D",
  "44C2",
  "B4C8",
  "4B37",
  "2189",
  "29B1",
  "906E",
  "31C3",
  "0C73",
  "EA82",
  "CDE703",
  "CBF43926",
  "E3069283",
  "2D3DD0AE",
  "0376E6E7",
  "B90956C775A41001",
  "995DC9BBDF1939FA",
  "6C40DF5F0B497347",
];

/** Slow bit-division reference uses bit arrays rather than the production lookup table. */
function reference(bytes: Uint8Array, parameters: CrcParameters): bigint {
  let bits = parameters.init
    .toString(2)
    .padStart(parameters.width, "0")
    .split("")
    .map(Number);
  const polynomial = parameters.poly
    .toString(2)
    .padStart(parameters.width, "0")
    .split("")
    .map(Number);
  for (const byte of bytes) {
    const data = byte.toString(2).padStart(8, "0").split("").map(Number);
    if (parameters.refin) data.reverse();
    for (const bit of data) {
      const feedback = (bits.shift() ?? 0) ^ bit;
      bits.push(0);
      if (feedback)
        bits = bits.map((value, index) => value ^ (polynomial[index] ?? 0));
    }
  }
  if (parameters.refout) bits.reverse();
  return BigInt(`0b${bits.join("")}`) ^ parameters.xorout;
}
describe("CRC calculation", () => {
  for (const [index, preset] of PRESETS.entries()) {
    it(`matches the check vector for ${preset.name}`, () => {
      const crc = new Crc(preset);
      crc.update(new TextEncoder().encode("123456789"));
      expect(
        crc
          .finish()
          .toString(16)
          .toUpperCase()
          .padStart(preset.width / 4, "0"),
      ).toBe(checks[index]);
    });
  }
  for (const width of [8, 16, 24, 32, 64])
    for (const refin of [false, true])
      for (const refout of [false, true]) {
        it(`matches bit division for ${width}/${refin}/${refout}, including empty input and chunks`, () => {
          const parameters = {
            width,
            poly: width === 8 ? 7n : 0x1021n,
            init: (1n << BigInt(width)) - 1n,
            xorout: 0x55n,
            refin,
            refout,
          };
          const bytes = Uint8Array.from({ length: 256 }, (_, byte) => byte);
          const crc = new Crc(parameters);
          expect(crc.finish()).toBe(reference(new Uint8Array(), parameters));
          crc.update(bytes.subarray(0, 7));
          crc.update(bytes.subarray(7));
          expect(crc.finish()).toBe(reference(bytes, parameters));
        });
      }
  it("rejects invalid widths and out-of-range values", () => {
    const valid = {
      width: 8,
      poly: 7n,
      init: 0n,
      xorout: 0n,
      refin: false,
      refout: false,
    };
    for (const patch of [
      { width: 7 },
      { poly: 256n },
      { poly: 0n },
      { init: -1n },
      { xorout: 256n },
    ])
      expect(() => new Crc({ ...valid, ...patch })).toThrow();
  });
});
describe("input encodings", () => {
  it("accepts a full-size HEX input without recursive pattern matching", () => {
    expect(parseInput("AA".repeat(512 * 1024), "hex", "utf8")).toHaveLength(
      512 * 1024,
    );
  });
  it("encodes Unicode and endian order without adding a BOM", () => {
    expect([...encodeText("中😀", "utf8")]).toEqual([
      0xe4, 0xb8, 0xad, 0xf0, 0x9f, 0x98, 0x80,
    ]);
    expect([...encodeText("😀", "utf16be")]).toEqual([0xd8, 0x3d, 0xde, 0]);
    expect([...encodeText("😀", "utf16le")]).toEqual([0x3d, 0xd8, 0, 0xde]);
    expect([...encodeText("😀", "utf32be")]).toEqual([0, 1, 0xf6, 0]);
    expect([...encodeText("😀", "utf32le")]).toEqual([0, 0xf6, 1, 0]);
    expect([...encodeText("ÿ", "latin1")]).toEqual([255]);
    expect(() => encodeText("é", "ascii")).toThrow();
    expect(() => encodeText("中", "latin1")).toThrow();
    expect(() => encodeText("\ud800", "utf8")).toThrow();
  });
  it("preserves text whitespace and strictly validates HEX and Base64", () => {
    expect([...parseInput(" A ", "text", "ascii")]).toEqual([32, 65, 32]);
    expect([...parseInput("00 FF\n80", "hex", "utf8")]).toEqual([0, 255, 128]);
    expect([...parseInput("AP+A", "base64", "utf8")]).toEqual([0, 255, 128]);
    for (const text of ["0", "0x01", "GG"])
      expect(() => parseInput(text, "hex", "utf8")).toThrow();
    for (const text of ["AA=", "AB==", "A===", "a_=="])
      expect(() => parseInput(text, "base64", "utf8")).toThrow();
    expect(parseInput("", "hex", "utf8")).toHaveLength(0);
  });
});
