/** Limits apply before dispatch, allocation and persistence. */
export const TOOL_LIMITS = Object.freeze({
  fileBytes: 50 * 1024 * 1024,
  textBytes: 1024 * 1024,
  chunkBytes: 32 * 1024,
});
/** Independent of DOM and Node; bytes are encoded for bounded JSON bridges. */
export function encodeToolBytes(bytes: Uint8Array): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let encoded = "";
  for (let offset = 0; offset < bytes.length; offset += 3) {
    const word =
      ((bytes[offset] ?? 0) << 16) |
      ((bytes[offset + 1] ?? 0) << 8) |
      (bytes[offset + 2] ?? 0);
    encoded += alphabet[(word >>> 18) & 63] ?? "";
    encoded += alphabet[(word >>> 12) & 63] ?? "";
    encoded +=
      offset + 1 < bytes.length ? (alphabet[(word >>> 6) & 63] ?? "") : "=";
    encoded += offset + 2 < bytes.length ? (alphabet[word & 63] ?? "") : "=";
  }
  return encoded;
}

/** Reject malformed padding and nonzero unused bits instead of dropping input. */
export function decodeToolBytes(encoded: string): Uint8Array {
  const paddingStart = encoded.indexOf("=");
  const padding = paddingStart < 0 ? 0 : encoded.length - paddingStart;
  if (
    encoded.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(encoded) ||
    padding > 2 ||
    (padding > 0 && encoded.slice(paddingStart) !== "=".repeat(padding))
  )
    throw new Error("Invalid Base64 input.");
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes = new Uint8Array(
    (encoded.length / 4) * 3 -
      (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0),
  );
  let outputIndex = 0;
  for (let offset = 0; offset < encoded.length; offset += 4) {
    const word =
      (alphabet.indexOf(encoded[offset] ?? "") << 18) |
      (alphabet.indexOf(encoded[offset + 1] ?? "") << 12) |
      (Math.max(0, alphabet.indexOf(encoded[offset + 2] ?? "")) << 6) |
      Math.max(0, alphabet.indexOf(encoded[offset + 3] ?? ""));
    if (outputIndex < bytes.length) bytes[outputIndex++] = word >>> 16;
    if (outputIndex < bytes.length) bytes[outputIndex++] = word >>> 8;
    if (outputIndex < bytes.length) bytes[outputIndex++] = word;
  }
  if (encodeToolBytes(bytes) !== encoded)
    throw new Error("Invalid Base64 padding bits.");
  return bytes;
}
