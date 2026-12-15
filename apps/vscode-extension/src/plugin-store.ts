/** Persist plugin metadata in globalState and source files in globalStorageUri. */
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import {
  createMamepError,
  discardLegacyStorage,
  fail,
  ok,
  type MamepError,
  type Result,
} from "@mamep2026/domain";
import {
  createEmptyPluginStoreData,
  PLUGIN_API_VERSION,
  PLUGIN_STORE_SCHEMA_VERSION,
  pluginStoreDataSchema,
  resourcePath,
  resourcesSchema,
  storedPluginMetadataSchema,
  separateRetired,
  type PluginStoreData,
  type PluginStorePort,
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

const sourceFiles: PluginSourceFiles = {
  mkdir: async (path) => {
    await fs.mkdir(path, { recursive: true });
  },
  read: (path) => fs.readFile(path, "utf8"),
  write: (path, source) =>
    fs.writeFile(path, source, { encoding: "utf8", flag: "wx" }),
  rename: (from, to) => fs.rename(from, to),
  remove: (path) => fs.unlink(path),
};
const STORE_KEY = "mamep2026.plugins.v0";
const STORAGE_VERSION = 0;
const MAX_PENDING_PLUGIN_SAVES = 32;
const SOURCE_FILE = /^[a-f0-9]{64}\.(?:mjs|resources\.json)$/;
const filePluginSchema = storedPluginMetadataSchema
  .extend({
    entryFile: resourcePath.regex(/^[a-f0-9]{64}\.resources\.json$/).optional(),
  })
  .strict();
const fileDataSchema = pluginStoreDataSchema.extend({
  plugins: filePluginSchema.array(),
});
type FilePlugin = Omit<StoredPlugin, "resources"> & {
  entryFile?: string | undefined;
};
interface FileIndex {
  storageVersion: typeof STORAGE_VERSION;
  schemaVersion: PluginStoreData["schemaVersion"];
  plugins: FilePlugin[];
  obsoleteFiles: string[];
}

function storeError(code: string, cause: unknown): MamepError {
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

function isMissing(cause: unknown): boolean {
  return cause instanceof Error && "code" in cause && cause.code === "ENOENT";
}

function validResources(content: string) {
  try {
    return resourcesSchema.safeParse(JSON.parse(content)).success;
  } catch {
    return false;
  }
}
function sourceName(source: string): string {
  return `${createHash("sha256").update(source, "utf8").digest("hex")}.resources.json`;
}

function isFileIndex(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && "storageVersion" in raw;
}

function parseIndex(raw: Record<string, unknown>): Result<FileIndex> {
  const parsed = fileDataSchema.safeParse(raw);
  if (
    raw.storageVersion !== STORAGE_VERSION ||
    !parsed.success ||
    !Array.isArray(raw.obsoleteFiles) ||
    !raw.obsoleteFiles.every(
      (name: unknown) => typeof name === "string" && SOURCE_FILE.test(name),
    )
  ) {
    return fail(
      storeError("PLUGIN_STORE_SCHEMA_INVALID", "Invalid plugin file index"),
    );
  }
  return ok({
    storageVersion: STORAGE_VERSION,
    ...parsed.data,
    obsoleteFiles: raw.obsoleteFiles,
  });
}

interface SalvagedIndex {
  index: FileIndex;
  unsupported: UnsupportedStoredPlugin[];
}

/** Best-effort manifest field from an entry that failed schema validation. */
function readEntryManifestField(
  entry: unknown,
  field: "id" | "apiVersion",
): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const manifest = (entry as { manifest?: unknown }).manifest;
  if (typeof manifest !== "object" || manifest === null) return null;
  const value = (manifest as Record<string, unknown>)[field];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Source file owned by an entry, even when its metadata no longer parses. */
function readEntryFile(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const value = (entry as { entryFile?: unknown }).entryFile;
  return typeof value === "string" && SOURCE_FILE.test(value) ? value : null;
}

export class GlobalStatePluginStore implements PluginStorePort {
  private pendingWrite: Promise<void> = Promise.resolve();
  private pendingSaveCount = 0;
  private recoveryRequired = false;
  private readonly directory: string;
  private readonly oldDirectory: string;
  private readonly discardLegacy: boolean;
  private readonly memento: KeyValueMemento;
  private readonly files: PluginSourceFiles;
  private readonly onIssue: (issue: MamepError) => void;

  constructor(
    memento: KeyValueMemento,
    globalStoragePath: string,
    files: PluginSourceFiles = sourceFiles,
    onIssue: (issue: MamepError) => void = (issue) => console.warn(issue),
    version?: string,
  ) {
    this.discardLegacy = discardLegacyStorage(version);
    this.oldDirectory = join(globalStoragePath, "plugin-sources");
    this.directory = join(globalStoragePath, "plugin-sources-v0");
    this.memento = memento;
    this.files = files;
    this.onIssue = onIssue;
  }

  /** Serialize reads and writes to keep the index consistent with its sources. */
  load(): Promise<Result<PluginStoreData>> {
    const read = this.pendingWrite.then(
      async (): Promise<Result<PluginStoreData>> => {
        try {
          if (this.recoveryRequired)
            throw new Error(
              "Plugin index restoration failed; retry save or restart the Extension Host",
            );
          if (this.discardLegacy) {
            await this.removeHistoricalSources();
            if (this.memento.get("mamep2026.plugins") !== undefined)
              await this.memento.update("mamep2026.plugins", undefined);
          }
          const raw = this.memento.get<unknown>(STORE_KEY);
          if (raw === undefined) return ok(createEmptyPluginStoreData());
          if (!isFileIndex(raw))
            return fail(
              storeError(
                "PLUGIN_STORE_SCHEMA_INVALID",
                "Expected a versioned plugin file index",
              ),
            );
          const { active, retired } = separateRetired(raw, true);
          if (!isFileIndex(active))
            return fail(
              storeError(
                "PLUGIN_STORE_SCHEMA_INVALID",
                "Invalid plugin file index",
              ),
            );
          const parsed = parseIndex(active);
          if (!parsed.ok) return parsed;
          const plugins: StoredPlugin[] = [];
          for (const { entryFile, ...metadata } of parsed.value.plugins) {
            if (entryFile === undefined) plugins.push(metadata);
            else {
              const entrySource = await this.files.read(
                join(this.directory, entryFile),
              );
              if (sourceName(entrySource) !== entryFile)
                throw new Error("Plugin source file digest mismatch");
              plugins.push({
                ...metadata,
                resources: resourcesSchema.parse(JSON.parse(entrySource)),
              });
            }
          }
          if (!retired.length) await this.cleanup(parsed.value);
          return ok({ schemaVersion: parsed.value.schemaVersion, plugins });
        } catch (cause) {
          return fail(storeError("PLUGIN_STORE_READ_FAILED", cause));
        }
      },
    );
    this.pendingWrite = read.then(() => undefined);
    return read;
  }

  /** 只读诊断：返回索引中无法解析或源文件不可用的记录。 */
  inspectUnsupported(): Promise<Result<readonly UnsupportedStoredPlugin[]>> {
    const read = this.pendingWrite.then(
      async (): Promise<Result<readonly UnsupportedStoredPlugin[]>> => {
        try {
          if (this.recoveryRequired)
            throw new Error(
              "Plugin index restoration failed; retry save or restart the Extension Host",
            );
          const raw = this.memento.get<unknown>(STORE_KEY);
          if (raw === undefined) return ok([]);
          const salvage = await this.salvageIndex(raw);
          if (!salvage.ok) return salvage;
          return ok(salvage.value.unsupported);
        } catch (cause) {
          return fail(storeError("PLUGIN_STORE_READ_FAILED", cause));
        }
      },
    );
    this.pendingWrite = read.then(() => undefined);
    return read;
  }

  /** 删除不可用记录：先提交干净索引，再复用 cleanup() 删除孤儿源文件。 */
  cleanupUnsupported(): Promise<Result<{ removed: number }>> {
    const write = this.pendingWrite.then(
      async (): Promise<Result<{ removed: number }>> => {
        try {
          if (this.recoveryRequired)
            throw new Error(
              "Plugin index restoration failed; retry save or restart the Extension Host",
            );
          const previous = this.memento.get<unknown>(STORE_KEY);
          if (previous === undefined) return ok({ removed: 0 });
          const salvage = await this.salvageIndex(previous);
          if (!salvage.ok) return salvage;
          if (salvage.value.unsupported.length === 0)
            return ok({ removed: 0 });
          const next = salvage.value.index;
          try {
            await this.memento.update(STORE_KEY, next);
          } catch (cause) {
            // VSCode may change its cached value before rejecting the disk update.
            // Restore the old value before a later load can clean its source files.
            try {
              await this.memento.update(STORE_KEY, previous);
            } catch (restoreCause) {
              this.recoveryRequired = true;
              return fail(
                storeError(
                  "PLUGIN_STORE_WRITE_FAILED",
                  new Error("Plugin index update and restoration failed", {
                    cause: { update: cause, restore: restoreCause },
                  }),
                ),
              );
            }
            throw cause;
          }
          this.recoveryRequired = false;
          await this.cleanup(next);
          return ok({ removed: salvage.value.unsupported.length });
        } catch (cause) {
          return fail(storeError("PLUGIN_STORE_WRITE_FAILED", cause));
        }
      },
    );
    this.pendingWrite = write.then(() => undefined);
    return write;
  }

  /**
   * 逐条抢救文件索引：保留可解析且源文件可读的记录；
   * 元数据损坏、源文件缺失或摘要不匹配的记录作为不可用项返回。
   * 其他 I/O 错误保持整体失败，避免瞬时错误误删插件。
   */
  private async salvageIndex(raw: unknown): Promise<Result<SalvagedIndex>> {
    if (
      !isFileIndex(raw) ||
      raw.storageVersion !== STORAGE_VERSION ||
      raw.schemaVersion !== PLUGIN_STORE_SCHEMA_VERSION ||
      !Array.isArray(raw.plugins) ||
      !Array.isArray(raw.obsoleteFiles) ||
      !raw.obsoleteFiles.every(
        (name: unknown) => typeof name === "string" && SOURCE_FILE.test(name),
      )
    )
      return fail(
        storeError(
          "PLUGIN_STORE_SCHEMA_INVALID",
          "Unsupported plugin file index",
        ),
      );
    const plugins: FilePlugin[] = [];
    const unsupported: UnsupportedStoredPlugin[] = [];
    const orphaned: string[] = [];
    for (let index = 0; index < raw.plugins.length; index += 1) {
      const entry = raw.plugins[index];
      const parsed = filePluginSchema.safeParse(entry);
      if (!parsed.success) {
        const apiVersion = readEntryManifestField(entry, "apiVersion");
        unsupported.push({
          pluginId: readEntryManifestField(entry, "id"),
          index,
          errorCode:
            apiVersion !== null && apiVersion !== PLUGIN_API_VERSION
              ? "PLUGIN_VERSION_INCOMPATIBLE"
              : "PLUGIN_STORE_SCHEMA_INVALID",
          message: parsed.error.message,
        });
        const entryFile = readEntryFile(entry);
        if (entryFile !== null) orphaned.push(entryFile);
        continue;
      }
      const metadata = parsed.data;
      if (metadata.entryFile !== undefined) {
        try {
          const entrySource = await this.files.read(
            join(this.directory, metadata.entryFile),
          );
          if (
            sourceName(entrySource) !== metadata.entryFile ||
            !validResources(entrySource)
          )
            throw new Error("Plugin source file digest mismatch");
        } catch (cause) {
          const digestMismatch =
            cause instanceof Error &&
            cause.message === "Plugin source file digest mismatch";
          if (!isMissing(cause) && !digestMismatch) throw cause;
          unsupported.push({
            pluginId: metadata.manifest.id,
            index,
            errorCode: "PLUGIN_STORE_READ_FAILED",
            message: digestMismatch
              ? "Plugin source file digest mismatch"
              : "Plugin source file is missing",
          });
          orphaned.push(metadata.entryFile);
          continue;
        }
      }
      plugins.push(metadata);
    }
    return ok({
      index: {
        storageVersion: STORAGE_VERSION,
        schemaVersion: PLUGIN_STORE_SCHEMA_VERSION,
        plugins,
        obsoleteFiles: [...new Set([...raw.obsoleteFiles, ...orphaned])],
      },
      unsupported,
    });
  }

  save(data: PluginStoreData): Promise<Result<void>> {
    const validated = pluginStoreDataSchema.safeParse(data);
    if (!validated.success)
      return Promise.resolve(
        fail(storeError("PLUGIN_STORE_SCHEMA_INVALID", validated.error)),
      );
    if (this.pendingSaveCount >= MAX_PENDING_PLUGIN_SAVES) {
      return Promise.resolve(
        fail({
          ...storeError(
            "PLUGIN_STORE_WRITE_FAILED",
            "Too many pending plugin saves",
          ),
          retryable: true,
        }),
      );
    }
    this.pendingSaveCount += 1;
    const write = this.pendingWrite.then(async () => {
      try {
        return await this.writeSnapshot(validated.data);
      } finally {
        this.pendingSaveCount -= 1;
      }
    });
    this.pendingWrite = write.then(() => undefined);
    return write;
  }

  /** Publish source files before the index. Keep old files until the index update succeeds. */
  private async writeSnapshot(data: PluginStoreData): Promise<Result<void>> {
    try {
      const previous = this.memento.get<unknown>(STORE_KEY);
      let obsoleteFiles: string[] = [];
      const { active, retired } = separateRetired(previous, true);
      if (isFileIndex(active)) {
        const parsed = parseIndex(active);
        if (!parsed.ok) return parsed;
        obsoleteFiles = [
          ...parsed.value.obsoleteFiles,
          ...parsed.value.plugins.flatMap((plugin) =>
            plugin.entryFile === undefined ? [] : [plugin.entryFile],
          ),
        ];
      } else if (previous !== undefined) {
        return fail(
          storeError(
            "PLUGIN_STORE_SCHEMA_INVALID",
            "Invalid previous plugin file index",
          ),
        );
      }
      const plugins: FilePlugin[] = [];
      for (const { resources, ...metadata } of data.plugins) {
        const entrySource = JSON.stringify(resources);
        if (resources === undefined) plugins.push(metadata);
        else {
          const entryFile = sourceName(entrySource);
          await this.publishSource(entryFile, entrySource);
          plugins.push({ ...metadata, entryFile });
        }
      }
      const activeFiles = new Set(plugins.map((plugin) => plugin.entryFile));
      const index: FileIndex = {
        storageVersion: STORAGE_VERSION,
        schemaVersion: data.schemaVersion,
        plugins,
        obsoleteFiles: [...new Set(obsoleteFiles)].filter(
          (name) => !activeFiles.has(name),
        ),
      };
      try {
        await this.memento.update(STORE_KEY, {
          ...index,
          plugins: [...index.plugins, ...retired],
        });
      } catch (cause) {
        // VSCode may change its cached value before rejecting the disk update.
        // Restore the old value before a later load can clean its source files.
        try {
          await this.memento.update(STORE_KEY, previous);
        } catch (restoreCause) {
          this.recoveryRequired = true;
          return fail(
            storeError(
              "PLUGIN_STORE_WRITE_FAILED",
              new Error("Plugin index update and restoration failed", {
                cause: { update: cause, restore: restoreCause },
              }),
            ),
          );
        }
        throw cause;
      }
      this.recoveryRequired = false;
      if (!retired.length) await this.cleanup(index);
      return ok(undefined);
    } catch (cause) {
      // A rejected Memento update can still change its cache. Retain all published
      // sources so both the previous disk index and that cache remain readable.
      return fail(storeError("PLUGIN_STORE_WRITE_FAILED", cause));
    }
  }

  /** Only remove source and staging files owned by the historical plugin store. */
  private async removeHistoricalSources(): Promise<void> {
    try {
      const info = await fs.lstat(this.oldDirectory);
      if (!info.isDirectory() || info.isSymbolicLink()) return;
      for (const file of await fs.readdir(this.oldDirectory, { withFileTypes: true })) {
        if (file.isFile() && (SOURCE_FILE.test(file.name) || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp$/.test(file.name))) {
          await fs.rm(join(this.oldDirectory, file.name), { force: true });
        }
      }
    } catch (cause) {
      if (!isMissing(cause)) throw cause;
    }
  }

  /** Reuse identical content; otherwise rename an exclusive temporary file and read it back. */
  private async publishSource(name: string, source: string): Promise<void> {
    const target = join(this.directory, name);
    try {
      if ((await this.files.read(target)) !== source)
        throw new Error("Existing plugin source differs from its digest");
      return;
    } catch (cause) {
      if (!isMissing(cause)) throw cause;
    }
    await this.files.mkdir(this.directory);
    const temporary = join(this.directory, `${randomUUID()}.tmp`);
    try {
      await this.files.write(temporary, source);
      await this.files.rename(temporary, target);
      if ((await this.files.read(target)) !== source)
        throw new Error("Published plugin source readback failed");
    } finally {
      try {
        await this.files.remove(temporary);
      } catch (cause) {
        if (!isMissing(cause)) this.reportCleanup(cause);
      }
    }
  }

  /** Cleanup failures retain the committed index and are retried on load or save. */
  private async cleanup(index: FileIndex): Promise<void> {
    const activeFiles = new Set(
      index.plugins.map((plugin) => plugin.entryFile),
    );
    const remaining: string[] = [];
    for (const name of index.obsoleteFiles) {
      if (activeFiles.has(name)) continue;
      try {
        await this.files.remove(join(this.directory, name));
      } catch (cause) {
        if (!isMissing(cause)) {
          remaining.push(name);
          this.reportCleanup(cause);
        }
      }
    }
    if (remaining.length !== index.obsoleteFiles.length) {
      // Only cleanup bookkeeping changes. The plugin snapshot is already committed.
      try {
        await this.memento.update(STORE_KEY, {
          ...index,
          obsoleteFiles: remaining,
        });
      } catch (cause) {
        this.reportCleanup(cause);
      }
    }
  }

  private reportCleanup(cause: unknown): void {
    // Cleanup must not report a committed save as failed and skip runtime revocation.
    try {
      this.onIssue({
        ...storeError("PLUGIN_STORE_CLEANUP_FAILED", cause),
        severity: "warning",
        retryable: true,
      });
    } catch {
      /* Diagnostics cannot change the committed store result. */
    }
  }
}
