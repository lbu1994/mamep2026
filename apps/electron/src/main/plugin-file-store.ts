/**
 * Electron 主进程插件文件仓储。
 * 实现 PluginStorePort：应用数据目录（app.getPath("userData")）下 plugins-v0.json
 * （schemaVersion 0，结构对齐 plugin-api PluginStoreData）。原子保存 + 单份 .bak 轮转 +
 * 损坏从备份恢复自愈，与 WorkspaceFileRepository同一模式；主文件缺失 = 首次
 * 启动返回空存储。路径与权限由主进程控制，Renderer 不直接触碰文件系统；跨边界经
 * HostMessage v0 plugin-store-load / plugin-store-save（载荷为结构化插件存储数据）。
 */
import { discardLegacyStorage, createMamepError } from "@mamep2026/domain";
import type { Result } from "@mamep2026/domain";
import { fail, ok } from "@mamep2026/domain";
import type {
  PluginStoreData,
  PluginStorePort,
  PluginStoreSalvage,
  UnsupportedStoredPlugin,
} from "@mamep2026/plugin-api/host";
import {
  createEmptyPluginStoreData,
  parsePluginStoreData,
  separateRetired,
  pluginStoreDataSchema,
  salvagePluginStoreData,
} from "@mamep2026/plugin-api/host";
import { access, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

const MAIN_FILE = "plugins-v0.json";
const BACKUP_FILE = "plugins-v0.json.bak";
const TEMP_FILE = "plugins-v0.json.tmp";

function pluginStoreError(
  code: string,
  technicalMessage: string,
  cause?: unknown,
) {
  return createMamepError({
    code,
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginStoreError",
    technicalMessage,
    cause,
  });
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/** 对原始 JSON 做逐条抢救；非法 JSON 或顶层不可识别返回 null。 */
function salvageStoredRaw(raw: string): PluginStoreSalvage | null {
  try {
    return salvagePluginStoreData(JSON.parse(raw));
  } catch {
    return null;
  }
}

function schemaInvalidError(technicalMessage: string) {
  return createMamepError({
    code: "PLUGIN_STORE_SCHEMA_INVALID",
    category: "plugin",
    severity: "error",
    retryable: false,
    userMessageKey: "errors.pluginStoreSchemaInvalid",
    technicalMessage,
  });
}

export class PluginFileStore implements PluginStorePort {
  private readonly dir: string;

  private readonly discardLegacy: boolean;

  constructor(dir: string, version?: string) {
    this.discardLegacy = discardLegacyStorage(version);
    this.dir = dir;
  }

  async load(readOnly = false): Promise<Result<PluginStoreData>> {
    try {
      if (!readOnly && this.discardLegacy) {
        for (const name of [
          "plugins.json.bak",
          "plugins.json",
          "plugins.json.tmp",
        ]) {
          await rm(path.join(this.dir, name), { force: true });
        }
      }
      const [primary, backup] = await Promise.all([
        this.readStored(MAIN_FILE),
        this.readStored(BACKUP_FILE),
      ]);
      for (const record of [primary, backup]) {
        if (
          record &&
          !record.result.ok &&
          record.result.error.code === "PLUGIN_STORE_VERSION_UNSUPPORTED"
        )
          return record.result;
      }
      if (!primary) return ok(createEmptyPluginStoreData());
      const parsed = primary.result;
      if (parsed.ok) return parsed;
      const split = splitRaw(primary.raw);
      if (split.retired.length) return parsePluginStoreData(split.active);
      if (!readOnly && backup?.result.ok) {
        await this.writeAtomic(backup.raw).catch(() => undefined);
        return backup.result;
      }
      // 主文件与备份皆不可用：返回主文件解析错误，UI 走既有错误提示路径。
      return parsed;
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_LOAD_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }

  private async readStored(name: string) {
    try {
      const raw = await readFile(path.join(this.dir, name), "utf8");
      return { raw, result: this.parseStored(raw) };
    } catch (cause) {
      if (isNodeError(cause) && cause.code === "ENOENT") return undefined;
      throw cause;
    }
  }

  private parseStored(raw: string): Result<PluginStoreData> {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return fail(
        createMamepError({
          code: "PLUGIN_STORE_SCHEMA_INVALID",
          category: "plugin",
          severity: "error",
          retryable: false,
          userMessageKey: "errors.pluginStoreSchemaInvalid",
          technicalMessage: "stored plugin store is not valid JSON",
        }),
      );
    }
    if (
      typeof data === "object" &&
      data !== null &&
      (!("schemaVersion" in data) || data.schemaVersion !== 0)
    )
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_VERSION_UNSUPPORTED",
          "Unsupported plugin store version",
        ),
      );
    const parsed = parsePluginStoreData(data);
    return parsed.ok ? parsed : fail(parsed.error);
  }

  async save(data: PluginStoreData): Promise<Result<void>> {
    try {
      // 落盘前校验（manifest 结构 + schemaVersion），非法数据不落盘。
      const validated = pluginStoreDataSchema.safeParse(data);
      if (!validated.success) {
        return fail(
          createMamepError({
            code: "PLUGIN_STORE_SCHEMA_INVALID",
            category: "plugin",
            severity: "error",
            retryable: false,
            userMessageKey: "errors.pluginStoreSchemaInvalid",
            technicalMessage: `plugin store data is invalid: ${validated.error.message}`,
          }),
        );
      }
      let retired: unknown[] = [];
      for (const name of [MAIN_FILE, BACKUP_FILE]) {
        const previous = await this.readStored(name);
        if (name === MAIN_FILE && previous && !previous.result.ok)
          retired = splitRaw(previous.raw).retired;
        if (
          previous &&
          !previous.result.ok &&
          previous.result.error.code === "PLUGIN_STORE_VERSION_UNSUPPORTED"
        )
          return previous.result;
      }
      await this.writeAtomic(
        JSON.stringify({
          ...validated.data,
          plugins: [...validated.data.plugins, ...retired],
        }),
      );
      return ok(undefined);
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_WRITE_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }

  /** 只读诊断：返回主/备中可抢救记录的不可用项。 */
  async inspectUnsupported(): Promise<
    Result<readonly UnsupportedStoredPlugin[]>
  > {
    try {
      const recovery = await this.readRecovery();
      if (!recovery.ok) return recovery;
      return ok(recovery.value.unsupported);
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_LOAD_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }

  /** 删除无法解析的记录，并把清理结果同时写入主文件与备份。 */
  async cleanupUnsupported(): Promise<Result<{ removed: number }>> {
    try {
      const recovery = await this.readRecovery();
      if (!recovery.ok) return recovery;
      const { data, unsupported } = recovery.value;
      if (unsupported.length === 0) return ok({ removed: 0 });
      const validated = pluginStoreDataSchema.safeParse(data);
      if (!validated.success)
        return fail(schemaInvalidError(validated.error.message));
      const content = JSON.stringify(validated.data);
      // 第一次写把旧坏主文件轮转为 .bak；再写一次让备份也成为干净数据，
      // 避免主文件再次损坏时从坏备份复活。
      await this.writeAtomic(content);
      await this.writeAtomic(content);
      return ok({ removed: unsupported.length });
    } catch (cause) {
      return fail(
        pluginStoreError(
          "PLUGIN_STORE_WRITE_FAILED",
          cause instanceof Error ? cause.message : String(cause),
          cause,
        ),
      );
    }
  }

  /** 按 load() 的优先级选择可抢救记录：主文件可用则用主文件，否则用备份。 */
  private async readRecovery(): Promise<Result<PluginStoreSalvage>> {
    const [primary, backup] = await Promise.all([
      this.readStored(MAIN_FILE),
      this.readStored(BACKUP_FILE),
    ]);
    if (primary === undefined)
      return ok({ data: createEmptyPluginStoreData(), unsupported: [] });
    for (const record of [primary, backup]) {
      if (record === undefined) continue;
      if (record.result.ok)
        return ok({ data: record.result.value, unsupported: [] });
      const salvage = salvageStoredRaw(record.raw);
      if (salvage !== null) return ok(salvage);
    }
    return primary.result.ok
      ? ok({ data: primary.result.value, unsupported: [] })
      : fail(primary.result.error);
  }

  /**
   * 原子写内容（对齐 WorkspaceFileRepository / TECH_DESIGN §19.4）：
   * 写临时文件 + fsync → 主文件轮转为 .bak → 临时文件替换为正式文件（Windows 兜底先删）。
   */
  private async writeAtomic(content: string): Promise<void> {
    const mainPath = path.join(this.dir, MAIN_FILE);
    const backupPath = path.join(this.dir, BACKUP_FILE);
    const tempPath = path.join(this.dir, TEMP_FILE);
    try {
      const handle = await open(tempPath, "w");
      try {
        await handle.writeFile(content, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (await fileExists(mainPath)) {
        await rm(backupPath, { force: true });
        await rename(mainPath, backupPath);
      }
      await rm(mainPath, { force: true });
      await rename(tempPath, mainPath);
    } catch (cause) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw cause;
    }
  }
}

function isNodeError(cause: unknown): cause is NodeJS.ErrnoException {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof (cause as { code?: unknown }).code === "string"
  );
}

function splitRaw(raw: string) {
  try {
    return separateRetired(JSON.parse(raw));
  } catch {
    return { active: null, retired: [] };
  }
}
