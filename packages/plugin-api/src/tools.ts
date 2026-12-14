import { pluginNamePattern } from "@mamep2026/domain";
import { z } from "zod";
import { devicePduSchema } from "./device-transfer";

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
const toolFormSchema = z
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
      type: z.literal("pixelDisplay"),
      visibleWhen,
      title,
      width: z.number().int().min(1).max(320),
      height: z.number().int().min(1).max(240),
    })
    .strict(),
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
export type ToolControl = z.infer<typeof control>;
export type ToolButton = z.infer<typeof button>;
export type ToolVisibility = z.infer<typeof visibility>;

/** A host-rendered device panel. All names, keys and placements belong to its plugin. */
const panelSchema = z
  .object({
    addressField: identifier,
    scaleField: identifier,
    startTitle: title,
    stopTitle: title,
    idleTitle: title,
    runningTitle: title,
    buttonGroups: z
      .array(z.object({ id: identifier, title }).strict())
      .min(1)
      .max(6)
      .optional(),
    stateTitles: z
      .object({
        off: title,
        on: title,
        slow: title,
        fast: title,
        flash: title,
        unavailable: title,
        unknown: title,
      })
      .strict(),
    indicators: z
      .array(z.object({ id: identifier, title, description: title }).strict())
      .min(1)
      .max(16),
    buttons: z
      .array(
        z
          .object({
            id: identifier,
            title,
            displayTitle: title.optional(),
            group: identifier.optional(),
            icon: z.enum(["home", "up", "down"]).optional(),
            row: z.number().int().min(1).max(8),
            column: z.number().int().min(1).max(3),
            span: z.number().int().min(1).max(3).optional(),
            shortcut: z
              .enum([
                "F1",
                "F2",
                "F3",
                "F4",
                "F5",
                "F6",
                "ArrowUp",
                "ArrowDown",
                "Home",
                "Enter",
                "Escape",
              ])
              .optional(),
            style: z
              .enum(["default", "danger", "accent", "primary"])
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();
export type ToolPanel = z.infer<typeof panelSchema>;

const sectionTool = toolFormSchema.extend({
  version: z.literal(0),
  sections: z.array(section).min(1).max(12),
});
export const toolDefinitionSchema = z.discriminatedUnion("mode", [
  sectionTool.extend({ mode: z.literal("form") }),
  sectionTool.extend({ mode: z.literal("interactive"), panel: panelSchema }),
  toolFormSchema.extend({
    version: z.literal(0),
    mode: z.literal("device"),
    device: z
      .object({
        resourceField: identifier,
        addressField: identifier,
        fileResources: z.array(z.string().max(80)).max(100).optional(),
      })
      .strict(),
  }),
]);
export const toolsContributionSchema = z
  .array(toolDefinitionSchema)
  .max(10)
  .superRefine((tools, ctx) => {
    if (new Set(tools.map((tool) => tool.id)).size !== tools.length)
      ctx.addIssue({ code: "custom", message: "Duplicate tool ID" });
    for (const tool of tools) {
      if (
        tool.mode === "device" &&
        (!tool.fields.some(
          (field) =>
            field.id === tool.device?.resourceField && field.type === "select",
        ) ||
          !tool.fields.some(
            (field) =>
              field.id === tool.device?.addressField && field.type === "text",
          ))
      )
        ctx.addIssue({ code: "custom", message: "Invalid device tool fields" });
      if (tool.mode === "device" && tool.device.fileResources !== undefined) {
        const resources = tool.fields.find(
          (field) => field.id === tool.device?.resourceField,
        )?.options;
        if (
          new Set(tool.device.fileResources).size !==
            tool.device.fileResources.length ||
          tool.device.fileResources.some(
            (value) => !resources?.some((option) => option.value === value),
          )
        )
          ctx.addIssue({ code: "custom", message: "Invalid file resources" });
      }
      if (
        new Set(tool.fields.map((field) => field.id)).size !==
        tool.fields.length
      )
        ctx.addIssue({ code: "custom", message: "Invalid tool fields" });
      const outputs =
        tool.mode === "device"
          ? []
          : tool.sections.flatMap((section) =>
              section.controls.filter((control) => control.type === "output"),
            );
      if (
        outputs.length > 10 ||
        new Set(outputs.map((output) => output.id)).size !== outputs.length
      )
        ctx.addIssue({ code: "custom", message: "Invalid output IDs" });
      if (tool.mode !== "device") {
        if (tool.mode === "interactive") {
          const panel = tool.panel;
          const shortcuts = panel.buttons.flatMap((button) =>
            button.shortcut ? [button.shortcut] : [],
          );
          if (new Set(shortcuts).size !== shortcuts.length)
            ctx.addIssue({
              code: "custom",
              message: "Duplicate panel shortcut",
            });
          if (panel.buttonGroups) {
            const groups = panel.buttonGroups;
            if (
              new Set(groups.map((group) => group.id)).size !== groups.length ||
              panel.buttons.some(
                (button) => !groups.some((group) => group.id === button.group),
              ) ||
              groups.some(
                (group) =>
                  !panel.buttons.some((button) => button.group === group.id),
              )
            )
              ctx.addIssue({
                code: "custom",
                message: "Invalid panel button groups",
              });
          } else if (
            panel.buttons.some((button) => button.group !== undefined)
          ) {
            ctx.addIssue({
              code: "custom",
              message: "Undeclared panel button group",
            });
          }
          const scale = tool.fields.find(
            (field) => field.id === panel.scaleField,
          );
          if (
            !tool.fields.some(
              (field) =>
                field.id === panel.addressField && field.type === "text",
            ) ||
            scale?.type !== "select" ||
            scale.options?.map((option) => option.value).join(",") !==
              "1,2,3,4,5" ||
            !scale.options.some((option) => option.value === scale.initial) ||
            new Set(panel.buttons.map((item) => item.id)).size !==
              panel.buttons.length ||
            new Set(panel.indicators.map((item) => item.id)).size !==
              panel.indicators.length ||
            panel.buttons.some((item) => item.column + (item.span ?? 1) > 4) ||
            tool.sections
              .flatMap((section) => section.controls)
              .filter((control) => control.type === "pixelDisplay").length !== 1
          )
            ctx.addIssue({
              code: "custom",
              message: "Invalid device panel declaration",
            });
        }
        if (
          tool.sections
            .flatMap((section) => section.controls)
            .filter((control) => control.type === "pixelDisplay").length > 1
        )
          ctx.addIssue({
            code: "custom",
            message: "Only one pixel display is allowed per tool",
          });
        const fields = new Set(tool.fields.map((field) => field.id));
        const shownFields = new Set<string>();
        const checkVisibility = (value?: ToolVisibility) => {
          if (value && "field" in value && !fields.has(value.field))
            ctx.addIssue({
              code: "custom",
              message: "Unknown visibility field",
            });
        };
        if (
          new Set(tool.sections.map((item) => item.id)).size !==
          tool.sections.length
        )
          ctx.addIssue({ code: "custom", message: "Duplicate section ID" });
        for (const section of tool.sections) {
          section.captions?.forEach((item) =>
            checkVisibility(item.visibleWhen),
          );
          for (const control of section.controls) {
            checkVisibility(control.visibleWhen);
            if (control.type === "actions")
              control.buttons.forEach((item) =>
                checkVisibility(item.visibleWhen),
              );
            if (control.type === "fields") {
              for (const { field } of control.items) {
                if (!fields.has(field) || shownFields.has(field))
                  ctx.addIssue({
                    code: "custom",
                    message: "Unknown or repeated field control",
                  });
                shownFields.add(field);
              }
            }
          }
        }
      }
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
const envelope = z
  .object({
    version: z.literal(0),
    toolId: z.string().regex(pluginNamePattern),
    sessionId: z.string().min(1).max(100),
  })
  .strict();
export type ToolContext = z.infer<typeof envelope>;
const source = z.enum(["text", "file"]).optional();
const offset = z.number().int().min(0).max(TOOL_LIMITS.fileBytes);
const selection = z.string().min(1).max(200);
const values = toolValuesSchema.optional();
export const toolRequestSchema = z
  .discriminatedUnion("event", [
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
    envelope.extend({ event: z.literal("tick") }),
    envelope.extend({
      event: z.literal("input"),
      keys: z
        .array(identifier)
        .max(20)
        .refine((keys) => new Set(keys).size === keys.length),
    }),
    envelope.extend({
      event: z.literal("receive"),
      response: z
        .array(z.number().int().min(0).max(255))
        .min(1)
        .max(253)
        .optional(),
      failure: z.string().min(1).max(1000).optional(),
    }),
    envelope.extend({
      event: z.literal("query"),
      values,
      view: z.enum(["table", "hex", "files", "text"]),
      offset,
      query: z.string().max(200).optional(),
      selection: selection.optional(),
    }),
    envelope.extend({ event: z.literal("export"), values, offset, selection }),
  ])
  .refine(
    (req) =>
      req.event !== "receive" ||
      (req.response === undefined) !== (req.failure === undefined),
  );
export type ToolEvent<
  K extends keyof ToolRequest = "version" | "toolId",
  T = ToolRequest,
> = T extends ToolRequest ? Omit<T, K> : never;
/** Bounded packed pixels fit the existing Worker message budget. */
export const toolPixelFrameSchema = z
  .object({
    format: z.enum(["rgb332", "rgb565rle"]),
    width: z.number().int().min(1).max(320),
    height: z.number().int().min(1).max(240),
    data: z.string().max(102400),
  })
  .strict()
  .refine((frame) => {
    try {
      const bytes = decodeToolBytes(frame.data);
      if (frame.format === "rgb332")
        return bytes.length === frame.width * frame.height;
      if (bytes.length % 4) return false;
      let pixels = 0;
      for (let offset = 0; offset < bytes.length; offset += 4) {
        const count = (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
        if (!count) return false;
        pixels += count;
        if (pixels > frame.width * frame.height) return false;
      }
      return pixels === frame.width * frame.height;
    } catch {
      return false;
    }
  }, "Invalid pixel frame length or encoding");
export type ToolPixelFrame = z.infer<typeof toolPixelFrameSchema>;

export const toolReplySchema = z
  .object({
    inputReady: z.boolean().optional(),
    pixelFrame: toolPixelFrameSchema.optional(),
    indicators: z
      .record(
        identifier,
        z
          .object({
            state: z.enum([
              "off",
              "on",
              "slow",
              "fast",
              "flash",
              "unavailable",
            ]),
            lit: z.boolean(),
          })
          .strict(),
      )
      .refine((value) => Object.keys(value).length <= 16)
      .optional(),
    exchange: devicePduSchema.optional(),
    progress: z.number().min(0).max(100).optional(),
    complete: z.boolean().optional(),
    notice: z.string().max(2000).optional(),
    result: z
      .object({
        columns: z.array(z.object({ id: identifier, title }).strict()).max(40),
        rows: z
          .array(z.record(z.string().max(100), z.string().max(4096)))
          .max(100),
        total: z.number().int().min(0).max(100000),
        hex: z.string().max(16384).optional(),
        text: z.string().max(32768).optional(),
        files: z
          .array(
            z
              .object({
                id: z.string().max(200),
                name: z.string().max(200),
                size: z
                  .number()
                  .int()
                  .min(0)
                  .max(16 * 1024 * 1024),
              })
              .strict(),
          )
          .max(128)
          .optional(),
      })
      .strict()
      .optional(),
    artifact: z
      .object({
        name: z
          .string()
          .min(1)
          .max(255)
          .refine(
            (value) =>
              !value.includes("/") &&
              !value.includes("\\") &&
              Array.from(value).every(
                (character) =>
                  character.charCodeAt(0) >= 32 &&
                  character.charCodeAt(0) !== 127,
              ),
          )
          .refine((value) => value !== "." && value !== ".."),
        mimeType: z.enum([
          "application/octet-stream",
          "application/zip",
          "application/wasm",
          "text/csv",
          "text/plain",
        ]),
        size: z
          .number()
          .int()
          .min(0)
          .max(8 * 1024 * 1024),
        data: z
          .string()
          .max(43692)
          .refine((value) => {
            try {
              decodeToolBytes(value);
              return true;
            } catch {
              return false;
            }
          }),
      })
      .strict()
      .optional(),
    values: toolValuesSchema.optional(),
    details: z.string().max(4096).optional(),
    outputs: z
      .record(identifier, z.string().max(4096))
      .refine((value) => Object.keys(value).length <= 10)
      .optional(),
    error: z.union([z.string().max(1000), title]).optional(),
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
