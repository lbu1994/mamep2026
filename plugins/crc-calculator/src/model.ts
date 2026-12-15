import { z } from "zod";
import { TOOL_LIMITS, decodeToolBytes } from "@mamep2026/plugin-api/sdk";
export {
  TOOL_LIMITS,
  encodeToolBytes,
  decodeToolBytes,
  PLUGIN_API_VERSION,
  definePlugin,
  type PluginManifest,
} from "@mamep2026/plugin-api/sdk";
const pluginNamePattern = /^[a-z][a-z0-9-]{0,79}$/;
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
export const fieldsSchema = z
  .record(identifier, scalar)
  .refine((value) => Object.keys(value).length <= 40);
const condition = z.object({ field: identifier, equals: scalar }).strict();
const formSchema = z
  .object({
    id: z.string().regex(pluginNamePattern),
    title,
    fields: z
      .array(
        z
          .object({
            id: identifier,
            title,
            type: z.enum(["text", "select", "boolean"]),
            initial: scalar,
            persist: z.literal(false).optional(),
            options: z
              .array(z.object({ value: z.string().max(80), title }).strict())
              .max(100)
              .optional(),
            enabledWhen: condition.optional(),
          })
          .strict(),
      )
      .max(40),
  })
  .strict();
// Local tools compose these bounded controls. Text and behavior are supplied by the declaration.
const visibility = z.union([
  condition.extend({ negate: z.literal(true).optional() }),
  z.object({ phase: z.enum(["idle", "running", "complete"]) }).strict(),
]);
const visibleWhen = visibility.optional();
const caption = z
  .object({ title, visibleWhen, announce: z.boolean().optional() })
  .strict();
const button = z
  .object({
    title,
    visibleWhen,
    style: z.enum(["primary", "default", "text"]).optional(),
    action: z.discriminatedUnion("type", [
      z
        .object({
          type: z.literal("run"),
          id: identifier,
          input: z
            .discriminatedUnion("type", [
              z.object({ type: z.literal("text"), tooLarge: title }).strict(),
              z.object({ type: z.literal("file"), missing: title }).strict(),
            ])
            .optional(),
        })
        .strict(),
      z.object({ type: z.literal("cancel") }).strict(),
      z.object({ type: z.literal("clearInput") }).strict(),
    ]),
  })
  .strict();
const control = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("fields"),
      visibleWhen,
      items: z
        .array(
          z
            .object({ field: identifier, wide: z.boolean().optional() })
            .strict(),
        )
        .min(1)
        .max(40),
      readOnlyWhenLocked: z.boolean().optional(),
      booleanLabels: z.object({ on: title, off: title }).strict().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("textInput"),
      visibleWhen,
      title,
      tooLarge: title,
    })
    .strict(),
  z
    .object({
      type: z.literal("fileInput"),
      visibleWhen,
      title,
      unavailable: title,
      prompt: title.optional(),
      sizeLabel: title.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("actions"),
      visibleWhen,
      buttons: z.array(button).min(1).max(20),
    })
    .strict(),
  z.object({ type: z.literal("details"), visibleWhen }).strict(),
  z.object({ type: z.literal("progress"), visibleWhen }).strict(),
  z.object({ type: z.literal("error"), visibleWhen }).strict(),
  z
    .object({
      type: z.literal("output"),
      visibleWhen,
      id: identifier,
      title,
      prominent: z.boolean().optional(),
      copy: z
        .object({
          title,
          copied: title,
          accessibleTitle: title.optional(),
          copiedAccessibleTitle: title.optional(),
          failed: title,
        })
        .strict()
        .optional(),
    })
    .strict(),
]);
const section = z
  .object({
    id: identifier,
    title,
    accessibleTitle: title.optional(),
    side: z.boolean().optional(),
    captions: z.array(caption).max(20).optional(),
    controls: z.array(control).min(1).max(40),
  })
  .strict();
export type FormControl = z.infer<typeof control>;
export type FormButton = z.infer<typeof button>;
export type Visibility = z.infer<typeof visibility>;
const sectionTool = formSchema.extend({
  version: z.literal(0),
  sections: z.array(section).min(1).max(12),
});
export const viewSchema = sectionTool.extend({ mode: z.literal("form") });
const envelope = z
  .object({
    version: z.literal(0),
    viewId: z.string().regex(pluginNamePattern),
    sessionId: z.string().min(1).max(100),
  })
  .strict();
export type ActionContext = z.infer<typeof envelope>;
const source = z.enum(["text", "file"]).optional();
const values = fieldsSchema.optional();
export const actionSchema = z.discriminatedUnion("event", [
  envelope.extend({
    event: z.literal("change"),
    values,
    changedField: identifier.optional(),
  }),
  envelope.extend({
    event: z.literal("start"),
    values,
    actionId: identifier.optional(),
    source,
  }),
  envelope.extend({
    event: z.literal("chunk"),
    source,
    data: z
      .string()
      .min(1)
      .max(43692)
      .refine((data) => {
        if (data.length > 43692) return false;
        try {
          return decodeToolBytes(data).length <= TOOL_LIMITS.chunkBytes;
        } catch {
          return false;
        }
      }),
  }),
  envelope.extend({ event: z.literal("finish") }),
  envelope.extend({ event: z.literal("cancel") }),
  envelope.extend({ event: z.literal("release") }),
]);
export type ActionData<
  K extends keyof Action = "version" | "viewId",
  T = Action,
> = T extends Action ? Omit<T, K> : never;
export const updateSchema = z
  .object({
    values: fieldsSchema.optional(),
    details: z.string().max(4096).optional(),
    outputs: z
      .record(identifier, z.string().max(4096))
      .refine((value) => Object.keys(value).length <= 10)
      .optional(),
    error: z.union([z.string().max(1000), title]).optional(),
  })
  .strict();
export type ViewDefinition = z.infer<typeof viewSchema>;
export type Fields = z.infer<typeof fieldsSchema>;
export type Action = z.infer<typeof actionSchema>;
export type ViewUpdate = z.infer<typeof updateSchema>;
