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
const text = z
  .string()
  .max(ANDROID_TEXT_FILE_MAX_BYTES)
  .refine(
    (value) =>
      value.length <= ANDROID_TEXT_FILE_MAX_BYTES &&
      new TextEncoder().encode(value).byteLength <= ANDROID_TEXT_FILE_MAX_BYTES,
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
    content: text,
    mimeType: z.enum(["application/json", "text/csv", "text/plain"]),
  })
  .strict();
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
