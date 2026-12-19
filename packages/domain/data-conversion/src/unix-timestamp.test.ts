import { describe, expect, it } from "vitest";
import {
  decodeTimestampWords,
  formatTimestampWords,
  parseTimestampWords,
} from "./unix-timestamp";
import {
  isValidRegisterCount,
  formatRawValues,
  parseCompositeText,
} from "./multi-register";
import { parseCellText } from "./data-types";

describe("unsigned Unix timestamps", () => {
  it.each([
    [[0, 0], "1970-01-01 00:00:00 UTC", "0"],
    [[0xffff, 0xffff], "2106-02-07 06:28:15 UTC", "4294967295"],
    [[0x6553, 0xf100], "2023-11-14 22:13:20 UTC", "1700000000"],
    [[0, 0, 0, 0], "1970-01-01 00:00:00.000 UTC", "0"],
    [
      [0, 0x018b, 0xcfe5, 0x687b],
      "2023-11-14 22:13:20.123 UTC",
      "1700000000123",
    ],
    [
      [0, 0xe677, 0xd21f, 0xdbff],
      "9999-12-31 23:59:59.999 UTC",
      "253402300799999",
    ],
    [[0, 0xe677, 0xd21f, 0xdc00], "253402300800000", "253402300800000"],
    [[0x20, 0, 0, 1], "9007199254740993", "9007199254740993"],
    [
      [0xffff, 0xffff, 0xffff, 0xffff],
      "18446744073709551615",
      "18446744073709551615",
    ],
  ] as const)("round-trips known words %j", (words, calendar, integer) => {
    expect(formatTimestampWords(words)).toEqual({ ok: true, value: calendar });
    expect(parseTimestampWords(calendar, words.length)).toEqual({
      ok: true,
      value: [...words],
    });
    expect(parseTimestampWords(integer, words.length)).toEqual({
      ok: true,
      value: [...words],
    });
    expect(formatRawValues([...words], "unix-timestamp")).toBe(calendar);
    expect(
      parseCompositeText(calendar, "unix-timestamp", words.length),
    ).toEqual({ ok: true, value: [...words] });
  });

  it.each([
    "2023-02-29 12:00:00",
    "2024-02-30 12:00:00",
    "2024-01-01 24:00:00",
    "2024-13-01 00:00:00",
    "2024-01-01 00:00:60",
    "1969-12-31 23:59:59",
    "-1",
    "+1",
    "1e3",
    "1.1",
    "",
    "18446744073709551616",
    "2024-01-01 00:00:00.1234",
  ])("rejects invalid input %s", (text) => {
    expect(parseTimestampWords(text, 4).ok).toBe(false);
  });

  it("accepts leap days and optional UTC syntax without local-time conversion", () => {
    expect(parseTimestampWords("2024-02-29T00:00:00.123Z", 4)).toEqual(
      parseTimestampWords("1709164800123", 4),
    );
    expect(parseTimestampWords("2024-02-29 00:00:00", 2)).toEqual(
      parseTimestampWords("1709164800", 2),
    );
    expect(parseTimestampWords("1970-01-01 00:00:01.000 UTC", 2)).toEqual({
      ok: true,
      value: [0, 1],
    });
    expect(parseTimestampWords("1970-01-01 00:00:01.001 UTC", 2).ok).toBe(
      false,
    );
    expect(parseTimestampWords("4294967296", 2).ok).toBe(false);
  });

  it.each([0, 1, 3, 5])("rejects %i registers", (count) => {
    expect(isValidRegisterCount("unix-timestamp", count)).toBe(false);
    expect(parseTimestampWords("0", count).ok).toBe(false);
    expect(decodeTimestampWords(Array<number>(count).fill(0)).ok).toBe(false);
  });

  it("rejects invalid words and single-word parsing", () => {
    for (const word of [-1, 65536, 0.1, NaN, Infinity])
      expect(decodeTimestampWords([0, word]).ok).toBe(false);
    expect(parseCellText("0", "unix-timestamp").ok).toBe(false);
  });
});
