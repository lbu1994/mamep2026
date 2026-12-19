import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { createMamepError, fail, ok, type MamepError, type Result } from "@mamep2026/domain";
import {
  pluginStoreDataSchema,
  resourcePath,
  resourcesSchema,
  storedPluginMetadataSchema,
  type PluginStoreData,
  type StoredPlugin,
  type UnsupportedStoredPlugin,
} from "@mamep2026/plugin-api/host";

/** Minimum globalState interface, also used by injected test stores. */
export interface KeyValueMemento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

/** File operations stay in the Extension Host and can fail independently. */
export interface PluginSourceFiles {
  mkdir(path: string): Promise<void>;
  read(path: string): Promise<string>;
  write(path: string, source: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export const sourceFiles: PluginSourceFiles = {
  mkdir: async (path) => {
    await fs.mkdir(path, { recursive: true });
  },
  read: (path) => fs.readFile(path, "utf8"),
  write: (path, source) => fs.writeFile(path, source, { encoding: "utf8", flag: "wx" }),
  rename: (from, to) => fs.rename(from, to),
  remove: (path) => fs.unlink(path),
};

export const STORE_KEY = "mamep2026.plugins.v0";

export const STORAGE_VERSION = 0;

export const MAX_PENDING_PLUGIN_SAVES = 32;

export const SOURCE_FILE = /^[a-f0-9]{64}\.(?:mjs|resources\.json)$/;

export const filePluginSchema = storedPluginMetadataSchema
  .extend({
    entryFile: resourcePath.regex(/^[a-f0-9]{64}\.resources\.json$/).optional(),
  })
  .strict();

const fileDataSchema = pluginStoreDataSchema.extend({
  plugins: filePluginSchema.array(),
});

export type FilePlugin = Omit<StoredPlugin, "resources"> & {
  entryFile?: string | undefined;
};

export interface FileIndex {
  storageVersion: typeof STORAGE_VERSION;
  schemaVersion: PluginStoreData["schemaVersion"];
  plugins: FilePlugin[];
  obsoleteFiles: string[];
}

export function storeError(code: string, cause: unknown): MamepError {
  return createMamepError({
    code,
    category: "plugin",
    userMessageKey:
      code === "PLUGIN_STORE_SCHEMA_INVALID"
        ? "errors.pluginStoreSchemaInvalid"
        : "errors.pluginStoreError",
    technicalMessage: cause instanceof Error ? cause.message : String(cause),
    cause,
  });
}

export function isMissing(cause: unknown): boolean {
  return cause instanceof Error && "code" in cause && cause.code === "ENOENT";
}

export function validResources(content: string) {
  try {
    return resourcesSchema.safeParse(JSON.parse(content)).success;
  } catch {
    return false;
  }
}

export function sourceName(source: string): string {
  return `${createHash("sha256").update(source, "utf8").digest("hex")}.resources.json`;
}

export function isFileIndex(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && "storageVersion" in raw;
}

export function parseIndex(raw: Record<string, unknown>): Result<FileIndex> {
  const parsed = fileDataSchema.safeParse(raw);
  if (
    raw.storageVersion !== STORAGE_VERSION ||
    !parsed.success ||
    !Array.isArray(raw.obsoleteFiles) ||
    !raw.obsoleteFiles.every((name: unknown) => typeof name === "string" && SOURCE_FILE.test(name))
  ) {
    return fail(storeError("PLUGIN_STORE_SCHEMA_INVALID", "Invalid plugin file index"));
  }
  return ok({
    storageVersion: STORAGE_VERSION,
    ...parsed.data,
    obsoleteFiles: raw.obsoleteFiles,
  });
}

export interface SalvagedIndex {
  index: FileIndex;
  unsupported: UnsupportedStoredPlugin[];
}

/** Best-effort manifest field from an entry that failed schema validation. */
export function readEntryManifestField(entry: unknown, field: "id" | "apiVersion"): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const manifest = (entry as { manifest?: unknown }).manifest;
  if (typeof manifest !== "object" || manifest === null) return null;
  const value = (manifest as Record<string, unknown>)[field];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Source file owned by an entry, even when its metadata no longer parses. */
export function readEntryFile(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const value = (entry as { entryFile?: unknown }).entryFile;
  return typeof value === "string" && SOURCE_FILE.test(value) ? value : null;
}
