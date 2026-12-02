import { z } from "zod";
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";
import { pluginManifestSchema } from "./manifest";
import type { PluginContentHasher } from "./plugin-approval";
import { assertPluginSourceBudget } from "./runtime-limits";

/** Hash the UTF-8 bytes of entrySource without trimming or newline conversion. */
export const pluginIntegritySchema = z
  .object({
    algorithm: z.literal("SHA-256"),
    encoding: z.literal("utf-8"),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type PluginIntegrity = z.infer<typeof pluginIntegritySchema>;

/** Distribution version is independent of the manifest API and store versions. */
export const pluginPackageSchema = z
  .object({
    format: z.literal("mamep-plugin"),
    schemaVersion: z.literal(1),
    manifest: pluginManifestSchema,
    entrySource: z.string().optional(),
    integrity: pluginIntegritySchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if ((value.entrySource === undefined) !== (value.integrity === undefined)) {
      context.addIssue({
        // Avoid loading Zod's compatibility constants in the startup path.
        code: "custom",
        message: "entrySource and integrity must appear together",
      });
    }
  });
export type PluginPackage = z.infer<typeof pluginPackageSchema>;

/** Parse JSON without executing it. Bare manifests remain a legacy input. */
export function parsePluginJson(text: string): Result<PluginPackage> {
  try {
    const data: unknown = JSON.parse(text);
    // Package-only fields must never be silently discarded as manifest fields.
    const isPackage =
      typeof data === "object" &&
      data !== null &&
      ["format", "schemaVersion", "manifest", "entrySource", "integrity"].some(
        (key) => key in data,
      );
    const parsed = pluginPackageSchema.safeParse(
      isPackage
        ? data
        : {
            format: "mamep-plugin",
            schemaVersion: 1,
            manifest: data,
          },
    );
    if (!parsed.success) return fail(pluginPackageError(parsed.error.message));
    if (parsed.data.entrySource !== undefined)
      assertPluginSourceBudget(parsed.data.entrySource);
    return ok(parsed.data);
  } catch (error) {
    return fail(pluginPackageError(String(error)));
  }
}

/** Create metadata only for freshly built or explicitly confirmed legacy source. */
export async function createPluginIntegrity(
  source: string,
  hash: PluginContentHasher,
): Promise<PluginIntegrity> {
  assertPluginSourceBudget(source);
  return {
    algorithm: "SHA-256",
    encoding: "utf-8",
    digest: await hash(source),
  };
}

/** Reject missing, unsupported or mismatched metadata before creating an executable runtime. */
export async function verifyPluginIntegrity(
  plugin: {
    entrySource?: string | undefined;
    integrity?: PluginIntegrity | undefined;
  },
  hash: PluginContentHasher,
): Promise<Result<void>> {
  if (plugin.entrySource === undefined) {
    return plugin.integrity === undefined
      ? ok(undefined)
      : fail(pluginPackageError("manifest-only plugin contains integrity"));
  }
  try {
    assertPluginSourceBudget(plugin.entrySource);
    const parsed = pluginIntegritySchema.safeParse(plugin.integrity);
    if (
      !parsed.success ||
      (await hash(plugin.entrySource)) !== parsed.data.digest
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
