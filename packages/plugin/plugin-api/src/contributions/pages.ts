import { z } from "zod";
import { pluginNamePattern } from "@mamep2026/domain";

export const resourcePath = z
  .string()
  .max(240)
  .regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/);
const id = z.string().regex(pluginNamePattern);
const notificationText = z.string().max(1024).trim().min(1);
export const pageNotificationSchema = z.union([
  notificationText.transform((message) => ({ type: "info" as const, message })),
  z
    .object({
      type: z.enum(["info", "success", "warning", "error"]),
      message: notificationText,
    })
    .strict(),
]);
export type PageNotificationType = z.output<
  typeof pageNotificationSchema
>["type"];

const title = z
  .object({
    "en-US": z.string().min(1).max(200),
    "zh-CN": z.string().min(1).max(200).optional(),
  })
  .strict();
export const pageCapabilities = [
  "plugin-page",
  "isolated-worker",
  "transferable-buffer",
  "wasm",
  "wasm-jspi",
  "device-transfer",
  "modbus-rtu",
  "modbus-tcp",
  "clipboard",
  "file-read",
  "file-write",
] as const;
export const pageSchema = z
  .object({
    id,
    title,
    entry: resourcePath,
    icon: resourcePath.optional(),
    instance: z.enum(["single", "multiple"]).default("single"),
    retention: z.enum(["keep-alive", "dispose-on-hide"]).default("keep-alive"),
    placement: z.enum(["sidebar", "command"]).default("sidebar"),
    requiredCapabilities: z.array(z.enum(pageCapabilities)).max(32).default([]),
  })
  .strict();
export const pageListSchema = z
  .array(pageSchema)
  .max(64)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Duplicate page",
  );
export const keybindingsSchema = z
  .array(
    z
      .object({
        page: id,
        key: z.enum([
          "F1",
          "F2",
          "F3",
          "F4",
          "F5",
          "F6",
          "Escape",
          "Enter",
          "ArrowDown",
          "ArrowUp",
          "ArrowLeft",
          "ArrowRight",
          "Home",
          "End",
        ]),
        preventDefault: z.boolean().optional(),
      })
      .strict(),
  )
  .max(128)
  .refine(
    (items) =>
      new Set(items.map((i) => i.page + ":" + i.key)).size === items.length,
  );
export const workersSchema = z
  .array(z.object({ id, entry: resourcePath }).strict())
  .max(16)
  .refine((items) => new Set(items.map((i) => i.id)).size === items.length);
export type PageContribution = z.output<typeof pageSchema>;
export type PageKeyBinding = z.output<typeof keybindingsSchema>[number];
