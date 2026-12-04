import { z } from "zod";

/** Limits apply before dispatch, allocation and persistence. */
export const TOOL_LIMITS = Object.freeze({
  fileBytes: 50 * 1024 * 1024,
  textBytes: 1024 * 1024,
  chunkBytes: 32 * 1024,
});
const title = z
  .object({
    "en-US": z.string().min(1).max(200),
    "zh-CN": z.string().max(200).optional(),
  })
  .strict();
const identifier = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9-]*$/)
  .max(80);
const scalar = z.union([z.string().max(4096), z.boolean()]);
export const toolValuesSchema = z
  .record(identifier, scalar)
  .refine((value) => Object.keys(value).length <= 40);
const condition = z.object({ field: identifier, equals: scalar }).strict();
export const toolDefinitionSchema = z
  .object({
    version: z.literal(1),
    id: identifier,
    title,
    fields: z
      .array(
        z
          .object({
            id: identifier,
            title,
            type: z.enum(["text", "select", "boolean"]),
            initial: scalar,
            options: z
              .array(z.object({ value: z.string().max(80), title }).strict())
              .max(100)
              .optional(),
            enabledWhen: condition.optional(),
          })
          .strict(),
      )
      .max(40),
    input: z
      .object({ title, formatField: identifier, fileValue: z.string().max(80) })
      .strict(),
    outputs: z.array(z.object({ id: identifier, title }).strict()).max(10),
  })
  .strict();
export const toolsContributionSchema = z
  .array(toolDefinitionSchema)
  .max(10)
  .superRefine((tools, ctx) => {
    if (new Set(tools.map((tool) => tool.id)).size !== tools.length)
      ctx.addIssue({ code: "custom", message: "Duplicate tool ID" });
    for (const tool of tools) {
      if (
        new Set(tool.fields.map((field) => field.id)).size !==
          tool.fields.length ||
        !tool.fields.some((field) => field.id === tool.input.formatField)
      )
        ctx.addIssue({ code: "custom", message: "Invalid tool fields" });
      if (
        new Set(tool.outputs.map((output) => output.id)).size !==
        tool.outputs.length
      )
        ctx.addIssue({ code: "custom", message: "Duplicate output ID" });
      for (const field of tool.fields) {
        if ((field.type === "boolean") !== (typeof field.initial === "boolean"))
          ctx.addIssue({
            code: "custom",
            message: "Invalid initial field type",
          });
        if (
          field.type === "select" &&
          (!field.options?.some((option) => option.value === field.initial) ||
            new Set(field.options.map((option) => option.value)).size !==
              field.options.length)
        )
          ctx.addIssue({ code: "custom", message: "Invalid select options" });
        if (
          field.enabledWhen !== undefined &&
          !tool.fields.some(
            (candidate) => candidate.id === field.enabledWhen?.field,
          )
        )
          ctx.addIssue({ code: "custom", message: "Unknown condition field" });
      }
    }
  });
export const toolRequestSchema = z
  .object({
    version: z.literal(1),
    toolId: identifier,
    sessionId: z.string().min(1).max(100),
    event: z.enum(["change", "start", "chunk", "finish", "cancel"]),
    values: toolValuesSchema.optional(),
    changedField: identifier.optional(),
    source: z.enum(["text", "file"]).optional(),
    data: z
      .string()
      .max(43692)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/)
      .optional(),
  })
  .strict();
export const toolReplySchema = z
  .object({
    values: toolValuesSchema.optional(),
    details: z.string().max(4096).optional(),
    outputs: z
      .record(identifier, z.string().max(4096))
      .refine((value) => Object.keys(value).length <= 10)
      .optional(),
    error: z.string().max(1000).optional(),
  })
  .strict();
export type ToolDefinition = z.infer<typeof toolDefinitionSchema>;
export type ToolValues = z.infer<typeof toolValuesSchema>;
export type ToolRequest = z.infer<typeof toolRequestSchema>;
export type ToolReply = z.infer<typeof toolReplySchema>;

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
