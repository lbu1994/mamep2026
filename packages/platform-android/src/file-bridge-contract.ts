import { z } from "zod";

/** Version shared with the native MamepFiles plugin. */
export const ANDROID_FILE_BRIDGE_VERSION = 1;
/** Maximum UTF-8 bytes per file. The native reader enforces this while streaming. */
export const ANDROID_TEXT_FILE_MAX_BYTES = 16 * 1024 * 1024;
export const ANDROID_FILE_NAME_MAX_LENGTH = 255;
export const MAMEP_FILE_METHODS = ["openTextFile", "saveTextFile"] as const;

const version = z.literal(ANDROID_FILE_BRIDGE_VERSION);
const fileName = z
  .string()
  .min(1)
  .max(ANDROID_FILE_NAME_MAX_LENGTH)
  .refine(
    (value) =>
      value.trim().length > 0 &&
      value !== "." &&
      value !== ".." &&
      !value.includes("/") &&
      !value.includes("\\") &&
      !Array.from(value).some(
        (character) =>
          character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      ),
    "Expected a file name without a path",
  );
/**
 * UTF-8 byte length without a platform global (`TextEncoder` is not in the
 * es2023-only lib). Lone surrogates count as U+FFFD (3 bytes), matching
 * `TextEncoder` replacement behaviour.
 */
function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

const text = z
  .string()
  .max(ANDROID_TEXT_FILE_MAX_BYTES)
  .refine(
    (value) =>
      value.length <= ANDROID_TEXT_FILE_MAX_BYTES &&
      utf8ByteLength(value) <= ANDROID_TEXT_FILE_MAX_BYTES,
    "Text exceeds the UTF-8 byte limit",
  );

export const androidOpenTextFileParamsSchema = z
  .object({
    version,
    suggestedName: fileName.optional(),
  })
  .strict();
export const androidSaveTextFileParamsSchema = z
  .object({
    version,
    suggestedName: fileName,
    encoding: z.enum(["utf8", "base64"]).optional(),
    content: text,
    mimeType: z.enum([
      "application/json",
      "text/csv",
      "text/plain",
      "application/octet-stream",
      "application/zip",
      "application/wasm",
    ]),
  })
  .strict()
  .refine(
    (value) =>
      value.encoding === "base64"
        ? value.content.length % 4 === 0 &&
          /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
            value.content,
          )
        : ["application/json", "text/csv", "text/plain"].includes(
            value.mimeType,
          ),
    "Invalid file encoding or MIME type",
  );
export const androidOpenTextFileResultSchema = z
  .object({
    version,
    content: text.nullable(),
  })
  .strict();
export const androidSaveTextFileResultSchema = z
  .object({
    version,
    saved: z.boolean(),
    // The selected URI stays native; it is not a reusable file-system capability.
    filePath: z.null(),
  })
  .strict();

export type AndroidOpenTextFileParams = z.infer<
  typeof androidOpenTextFileParamsSchema
>;
export type AndroidSaveTextFileParams = z.infer<
  typeof androidSaveTextFileParamsSchema
>;

/** Raw results must be checked by AndroidTextFileHost before reaching shared code. */
export interface AndroidFileBridge {
  openTextFile(options: AndroidOpenTextFileParams): Promise<unknown>;
  saveTextFile(options: AndroidSaveTextFileParams): Promise<unknown>;
}
