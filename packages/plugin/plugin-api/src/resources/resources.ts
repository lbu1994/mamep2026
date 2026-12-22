import { utf8Bytes } from "../runtime/runtime-limits";
import { z } from "zod";
import { resourcePath, pageListSchema, keybindingsSchema } from "../contributions/pages";
import type { PluginManifest } from "../manifest/manifest";

const MiB = 1024 * 1024;
export const RESOURCE_LIMITS = {
  javascript: 2 * MiB,
  wasm: 16 * MiB,
  package: 32 * MiB,
  bundle: 64 * MiB,
  count: 256,
  icon: 64 * 1024,
} as const;
const resource = z
  .object({
    path: resourcePath,
    type: z.enum(["javascript", "css", "wasm", "svg", "image", "json", "font"]),
    encoding: z.enum(["utf-8", "base64"]),
    content: z.string().max(Math.ceil(RESOURCE_LIMITS.package / 3) * 4),
  })
  .strict();
export type PluginResource = z.infer<typeof resource>;

export function resourceSize(item: PluginResource) {
  if (item.encoding === "utf-8")
    return utf8Bytes(item.content, RESOURCE_LIMITS.package);
  return (
    (item.content.length / 4) * 3 -
    (item.content.endsWith("==") ? 2 : item.content.endsWith("=") ? 1 : 0)
  );
}
export const resourcesSchema = z
  .array(resource)
  .min(1)
  .max(RESOURCE_LIMITS.count)
  .superRefine((items, ctx) => {
    const paths = new Set<string>();
    let total = 0;
    for (const item of items) {
      const text = ["javascript", "css", "json", "svg"].includes(item.type);
      const bytes = resourceSize(item);
      total += bytes;
      if (
        paths.has(item.path) ||
        text !== (item.encoding === "utf-8") ||
        !bytes ||
        total > RESOURCE_LIMITS.package ||
        (item.type === "javascript" && bytes > RESOURCE_LIMITS.javascript) ||
        (item.type === "wasm" && bytes > RESOURCE_LIMITS.wasm) ||
        (!text &&
          (item.content.length % 4 !== 0 ||
            (item.content.endsWith("==")
              ? !/[AQgw]==$/.test(item.content)
              : item.content.endsWith("=") &&
                !/[AEIMQUYcgkosw048]=$/.test(item.content)) ||
            /[^A-Za-z0-9+/]/.test(item.content.replace(/={1,2}$/, ""))))
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Invalid resource or resource limit exceeded: " + item.path,
        });
        return;
      }
      paths.add(item.path);
    }
  });
/** A device-only package has no code, worker, view or execution request. */
export function isDeviceOnly(
  manifest: PluginManifest,
  items?: readonly PluginResource[],
) {
  const entries = manifest.contributes.deviceDescriptions;
  return (
    Array.isArray(entries) &&
    entries.length > 0 &&
    items?.length === entries.length &&
    !manifest.entry &&
    !manifest.workers?.length &&
    !manifest.executionRequirements &&
    !manifest.permissions.length &&
    Object.keys(manifest.contributes).every(
      (k) => k === "deviceDescriptions" || k === "documentation",
    ) &&
    items.every((r) => r.type === "json" && r.encoding === "utf-8")
  );
}
export function checkEntries(
  manifest: PluginManifest,
  items: PluginResource[] = [],
) {
  const byPath = new Map(items.map((item) => [item.path, item.type]));
  const definitions = manifest.contributes.deviceDescriptions;
  if (Array.isArray(definitions) && definitions.length) {
    if (definitions.some((entry) => byPath.get(entry?.source) !== "json"))
      return false;
    if (isDeviceOnly(manifest, items)) return true;
  }
  const views = ["pages", "panels", "settingsPages"].flatMap(
    (key) => pageListSchema.safeParse(manifest.contributes[key]).data ?? [],
  );
  const keys =
    keybindingsSchema.safeParse(manifest.contributes.keybindings).data ?? [];
  const ids = new Set(views.map((view) => view.id));
  if (ids.size !== views.length || keys.some((k) => !ids.has(k.page)))
    return false;
  if (
    views.length &&
    (!manifest.permissions.includes("ui-contribution") ||
      !manifest.platform.web)
  )
    return false;
  if (
    views.some(
      (view) =>
        view.icon &&
        !items.some(
          (item) =>
            item.path === view.icon &&
            ["svg", "image"].includes(item.type) &&
            resourceSize(item) <= RESOURCE_LIMITS.icon,
        ),
    )
  )
    return false;
  const entries = [...views, ...(manifest.workers ?? [])].map(
    (item) => item.entry,
  );
  const extension = Object.values(manifest.entry ?? {}).filter(
    (path): path is string => !!path,
  );
  if (!extension.length && !views.length && items.length)
    extension.push("extension.js");
  if (views.length && !manifest.entry && byPath.has("extension.js"))
    return false;
  if (
    views.length &&
    !manifest.entry &&
    manifest.executionRequirements?.requiredExecution === "same-process"
  )
    return false;
  if (extension.some((path) => entries.includes(path))) return false;
  return (
    [...entries, ...extension].every(
      (path) => byPath.get(path) === "javascript",
    ) &&
    (!items.length || !!(views.length || extension.length))
  );
}
export function extensionSource(
  manifest: PluginManifest,
  resources: PluginResource[],
  platform: "web" | "node",
) {
  const path =
    manifest.entry?.[platform] ??
    (manifest.entry === undefined ? "extension.js" : manifest.entry.web);
  return resources.find(
    (item) => item.path === path && item.type === "javascript",
  )?.content;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}
export function packageContent(
  manifest: PluginManifest,
  resources: readonly PluginResource[] = [],
) {
  return JSON.stringify(canonical({ manifest, resources }));
}

/** Package a standalone extension module under the default entry path. */
export function extensionResources(
  content: string,
  path = "extension.js",
): PluginResource[] {
  return [{ path, type: "javascript", encoding: "utf-8", content }];
}
