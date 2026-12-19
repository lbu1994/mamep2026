import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";

const WORD_BITS = 16n;
const WORD_MASK = 0xffffn;
const MILLISECONDS_PER_SECOND = 1000n;
/** Last millisecond that can be displayed with a four-digit year. */
export const MAX_TIMESTAMP_DATE_MS = 253402300799999n;
const UTC_DATE =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{3}))?(?: UTC|Z)?$/;

/** Identify the built-in unsigned Unix timestamp type. */
export function isUnixTimestampType(type: string): type is "unix-timestamp" {
  return type === "unix-timestamp";
}

function timestampError(code: string, technicalMessage: string) {
  return createMamepError({
    code,
    category: "validation",
    userMessageKey:
      code === "DATA_OUT_OF_RANGE"
        ? "errors.dataOutOfRange"
        : code === "DATA_INVALID_REGISTER_COUNT"
          ? "errors.dataInvalidRegisterCount"
          : "errors.dataInvalidNumber",
    technicalMessage,
  });
}

/** Decode two unsigned seconds words or four unsigned milliseconds words, high word first. */
export function decodeTimestampWords(
  values: readonly number[],
): Result<bigint> {
  if (values.length !== 2 && values.length !== 4) {
    return fail(
      timestampError(
        "DATA_INVALID_REGISTER_COUNT",
        "Unix timestamps require two or four registers",
      ),
    );
  }
  let timestamp = 0n;
  for (const word of values) {
    if (!Number.isInteger(word) || word < 0 || word > Number(WORD_MASK)) {
      return fail(
        timestampError(
          "DATA_OUT_OF_RANGE",
          "Register word must be an unsigned 16-bit integer",
        ),
      );
    }
    timestamp = (timestamp << WORD_BITS) | BigInt(word);
  }
  return ok(timestamp);
}

/** Format UTC dates through year 9999; larger timestamps remain exact decimal integers. */
export function formatTimestampWords(
  values: readonly number[],
): Result<string> {
  const decoded = decodeTimestampWords(values);
  if (!decoded.ok) return decoded;
  const milliseconds =
    values.length === 2
      ? decoded.value * MILLISECONDS_PER_SECOND
      : decoded.value;
  if (milliseconds > MAX_TIMESTAMP_DATE_MS) return ok(decoded.value.toString());
  const iso = new Date(Number(milliseconds)).toISOString();
  return ok(
    `${iso.slice(0, values.length === 2 ? 19 : 23).replace("T", " ")} UTC`,
  );
}

/**
 * Parse a UTC calendar value or unsigned decimal timestamp into high-word-first words.
 * Two words use seconds; four use milliseconds. Reject invalid dates and lost precision.
 */
export function parseTimestampWords(
  text: string,
  registerCount: number,
): Result<number[]> {
  if (registerCount !== 2 && registerCount !== 4) {
    return fail(
      timestampError(
        "DATA_INVALID_REGISTER_COUNT",
        "Unix timestamps require two or four registers",
      ),
    );
  }
  const trimmed = text.trim();
  let timestamp: bigint;
  if (/^\d+$/.test(trimmed)) {
    timestamp = BigInt(trimmed);
  } else {
    const match = UTC_DATE.exec(trimmed);
    if (match === null) {
      return fail(
        timestampError(
          "DATA_INVALID_NUMBER",
          "Expected a UTC date or an unsigned decimal timestamp",
        ),
      );
    }
    const iso = `${match[1]}T${match[2]}.${match[3] ?? "000"}Z`;
    const milliseconds = Date.parse(iso);
    // Round-trip validation rejects calendar normalization, including February 30 and 24:00.
    if (
      !Number.isFinite(milliseconds) ||
      new Date(milliseconds).toISOString() !== iso
    ) {
      return fail(
        timestampError("DATA_INVALID_NUMBER", "Invalid UTC calendar date"),
      );
    }
    if (
      milliseconds < 0 ||
      (registerCount === 2 &&
        milliseconds % Number(MILLISECONDS_PER_SECOND) !== 0)
    ) {
      return fail(
        timestampError(
          "DATA_OUT_OF_RANGE",
          "Date is negative or has unsupported millisecond precision",
        ),
      );
    }
    timestamp =
      BigInt(milliseconds) /
      (registerCount === 2 ? MILLISECONDS_PER_SECOND : 1n);
  }
  const maximum = (1n << (WORD_BITS * BigInt(registerCount))) - 1n;
  if (timestamp > maximum) {
    return fail(
      timestampError(
        "DATA_OUT_OF_RANGE",
        "Timestamp exceeds its unsigned register width",
      ),
    );
  }
  const words: number[] = [];
  for (let wordIndex = registerCount - 1; wordIndex >= 0; wordIndex -= 1) {
    words.push(
      Number((timestamp >> (BigInt(wordIndex) * WORD_BITS)) & WORD_MASK),
    );
  }
  return ok(words);
}
