import { BUILTIN_CONTRIBUTION_POINTS } from "../contributions/builtin-contribution-points";
import { z } from "zod";
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";
import {
  type PluginManifest,
  PLUGIN_API_VERSION,
  pluginManifestSchema,
} from "./manifest";
import type { PluginContentHasher } from "../permissions/plugin-approval";
import {
  resourcesSchema,
  checkEntries,
  packageContent,
  type PluginResource,
  resourceSize,
  RESOURCE_LIMITS,
} from "../resources/resources";

/** Hash the canonical manifest and resource list. */
export const pluginIntegritySchema = z
  .object({
    algorithm: z.literal("SHA-256"),
    encoding: z.literal("utf-8"),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type PluginIntegrity = z.infer<typeof pluginIntegritySchema>;

/** 安装和恢复都只接受当前的贡献点名称与结构。运行时缺少依赖由注册表逐项隔离。 */
export const packagedManifestSchema = pluginManifestSchema
  .extend({
    apiVersion: z.literal(PLUGIN_API_VERSION),
  })
  .superRefine((manifest, ctx) => {
    for (const [id, payload] of Object.entries(manifest.contributes)) {
      const point = BUILTIN_CONTRIBUTION_POINTS.find(
        (point) => point.id === id,
      );
      const parsed = point?.schema.safeParse(payload);
      if (!parsed?.success)
        ctx.addIssue({
          code: "custom",
          path: ["contributes", id],
          message: parsed?.error.message ?? "Unknown contribution point",
        });
    }
  });

/** Distribution version is independent of the manifest API and store versions. */
export const pluginPackageSchema = z
  .object({
    format: z.literal("mamep-plugin"),
    schemaVersion: z.literal(0),
    manifest: packagedManifestSchema,
    resources: resourcesSchema.optional(),
    integrity: pluginIntegritySchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (!checkEntries(value.manifest, value.resources))
      context.addIssue({
        code: "custom",
        message: "Invalid page, worker or extension entry",
      });
    if ((value.resources === undefined) !== (value.integrity === undefined)) {
      context.addIssue({
        // Avoid loading Zod's compatibility constants in the startup path.
        code: "custom",
        message: "resources and integrity must appear together",
      });
    }
  });
export type PluginPackage = z.infer<typeof pluginPackageSchema>;

/** A bundle installs several complete plugin packages through one local file. */
export const pluginBundleSchema = z
  .object({
    format: z.literal("mamep-plugin-bundle"),
    schemaVersion: z.literal(0),
    plugins: z.array(pluginPackageSchema).min(1),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.plugins
        .flatMap((p) => p.resources ?? [])
        .reduce((n, r) => n + resourceSize(r), 0) > RESOURCE_LIMITS.bundle
    )
      context.addIssue({ code: "custom", message: "Plugin bundle too large" });
    const ids = value.plugins.map((plugin) => plugin.manifest.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message: "duplicate plugin ID in bundle",
      });
    }
  });
export type PluginBundle = z.infer<typeof pluginBundleSchema>;
export type PluginDistribution = PluginPackage | PluginBundle;

/** Parse one package value without executing it. */
function parsePackageValue(data: unknown): Result<PluginPackage> {
  const parsed = pluginPackageSchema.safeParse(data);
  if (!parsed.success) return fail(pluginPackageError(parsed.error.message));
  return ok(parsed.data);
}

/** Parse one bundle value, enforcing the same per-package source budget. */
function parseBundleValue(data: unknown): Result<PluginBundle> {
  const parsed = pluginBundleSchema.safeParse(data);
  if (!parsed.success) return fail(pluginPackageError(parsed.error.message));
  return ok(parsed.data);
}

/** Parse JSON without executing it. Only versioned packages are accepted. */
export function parsePluginJson(text: string): Result<PluginPackage> {
  try {
    return parsePackageValue(JSON.parse(text));
  } catch (error) {
    return fail(pluginPackageError(String(error)));
  }
}

/** Parse a versioned bundle without executing any embedded plugin source. */
export function parsePluginBundleJson(text: string): Result<PluginBundle> {
  try {
    return parseBundleValue(JSON.parse(text));
  } catch (error) {
    return fail(pluginPackageError(String(error)));
  }
}

/** Parse a single package or bundle and preserve the caller's existing entry path. */
export function parsePluginDistributionJson(
  text: string,
): Result<PluginDistribution> {
  try {
    const data: unknown = JSON.parse(text);
    if (
      typeof data === "object" &&
      data !== null &&
      !Array.isArray(data) &&
      (data as { format?: unknown }).format === "mamep-plugin-bundle"
    ) {
      return parseBundleValue(data);
    }
    return parsePackageValue(data);
  } catch (error) {
    return fail(pluginPackageError(String(error)));
  }
}

/** Create metadata only for the UTF-8 source of a canonical distribution package. */
export async function createPluginIntegrity(
  source: string,
  hash: PluginContentHasher,
): Promise<PluginIntegrity> {
  return {
    algorithm: "SHA-256",
    encoding: "utf-8",
    digest: await hash(source),
  };
}

/** Reject missing, unsupported or mismatched metadata before creating an executable runtime. */
export async function verifyPluginIntegrity(
  plugin: {
    manifest: PluginManifest;
    resources?: PluginResource[] | undefined;
    integrity?: PluginIntegrity | undefined;
  },
  hash: PluginContentHasher,
): Promise<Result<void>> {
  if (!checkEntries(plugin.manifest, plugin.resources))
    return fail(pluginPackageError("Invalid resource entry"));
  if (plugin.resources === undefined) {
    return plugin.integrity === undefined
      ? ok(undefined)
      : fail(pluginPackageError("manifest-only plugin contains integrity"));
  }
  try {
    resourcesSchema.parse(plugin.resources);
    const parsed = pluginIntegritySchema.safeParse(plugin.integrity);
    if (
      !parsed.success ||
      (await hash(packageContent(plugin.manifest, plugin.resources))) !==
        parsed.data.digest
    ) {
      return fail(pluginPackageError("plugin source integrity check failed"));
    }
    return ok(undefined);
  } catch (error) {
    return fail(pluginPackageError(String(error)));
  }
}

export function pluginPackageError(technicalMessage: string) {
  return createMamepError({
    code: "PLUGIN_PACKAGE_INVALID",
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginPackageInvalid",
    technicalMessage,
  });
}
