/**
 * 插件存储 Port 与数据契约。
 * 已安装插件（manifest + 启用状态）为应用级资产，非工作区数据；UI 不直接调用
 * IndexedDB/文件系统，只通过该接口访问。三端实现：
 * - 浏览器：IndexedDB KV（apps/web `IndexedDBPluginStore`，复用 createIdbKeyValueStore）；
 * - Electron：主进程 userData `plugins-v0.json`（apps/electron `PluginFileStore`，原子保存 + .bak）；
 * - VSCode: Extension Host globalState metadata and globalStorageUri source files.
 * 存储 schema 版本独立于工作区 schemaVersion / 消息协议版本。
 */
import {
  checkEntries,
  resourcesSchema,
  type PluginResource,
} from "../resources/resources";
import { z } from "zod";
import {
  packagedManifestSchema,
  pluginIntegritySchema,
  type PluginIntegrity,
} from "../manifest/plugin-package";
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";
import { pluginApprovalSchema, type PluginApproval } from "../permissions/plugin-approval";
import { PLUGIN_API_VERSION, type PluginManifest } from "../manifest/manifest";

/** Storage schema is frozen until app 1.0.0. */
export const PLUGIN_STORE_SCHEMA_VERSION = 0 as const;

/**
 * 插件执行模式：isolated=隔离线程执行（默认，Web Worker /
 * worker_threads）；same-process=与应用同进程执行（用户在安装确认框中显式授权后使用，
 * 用于贡献 codec/dataType/addressTransform 等**同步**能力）。
 */
export type PluginExecutionMode = "isolated" | "same-process";

export interface StoredPlugin {
  /** User-approved content. Missing records require confirmation before execution. */
  approval?: PluginApproval | undefined;
  manifest: PluginManifest;
  enabled: boolean;
  /** 插件资源集合：可执行插件持久化用；纯清单插件无此字段。 */
  resources?: PluginResource[] | undefined;
  integrity?: PluginIntegrity | undefined;
  /** 执行模式：无 resources（纯清单）时缺省；有执行面时必填。 */
  executionMode?: PluginExecutionMode | undefined;
}

export interface PluginStoreData {
  schemaVersion: typeof PLUGIN_STORE_SCHEMA_VERSION;
  plugins: StoredPlugin[];
}

/** 注册表快照（与 PluginStoreData 同构起不再含 seeded 装配状态）。 */
export type PluginStoreSnapshot = Pick<
  PluginStoreData,
  "schemaVersion" | "plugins"
>;

/** 存储数据 Zod 校验（主进程/扩展宿主/测试在落盘前校验，与 manifest 校验一致）。 */
const storedPluginRecord = z
  .object({
    approval: pluginApprovalSchema.optional(),
    manifest: packagedManifestSchema,
    enabled: z.boolean(),
    resources: resourcesSchema.optional(),
    integrity: pluginIntegritySchema.optional(),
    executionMode: z.enum(["isolated", "same-process"]).optional(),
  })
  .strict();
export const storedPluginMetadataSchema = storedPluginRecord.omit({
  resources: true,
});
export const storedPluginSchema = storedPluginRecord.refine(
  (item) => checkEntries(item.manifest, item.resources),
  "Missing or invalid plugin resource",
);
export const pluginStoreDataSchema = z.object({
  schemaVersion: z.literal(PLUGIN_STORE_SCHEMA_VERSION),
  plugins: z.array(storedPluginSchema),
});
export type StoredPluginZod = z.infer<typeof storedPluginSchema>;
export type PluginStoreDataZod = z.infer<typeof pluginStoreDataSchema>;

/** 空插件存储（首次启动 / 无已安装插件时 load 的兜底）。 */
export function createEmptyPluginStoreData(): PluginStoreData {
  return {
    schemaVersion: PLUGIN_STORE_SCHEMA_VERSION,
    plugins: [],
  };
}

/** Validate the current storage format before registering any plugins. */
export function parsePluginStoreData(input: unknown): Result<PluginStoreData> {
  const parsed = pluginStoreDataSchema.safeParse(input);
  return parsed.success
    ? ok(parsed.data)
    : fail(schemaInvalidError(parsed.error.message));
}

/** 存储中无法通过当前 Schema 解析的已安装插件记录（用于逐条清理）。 */
export interface UnsupportedStoredPlugin {
  /** manifest.id 可读时尽力提取；记录整体不可读时为 null。 */
  pluginId: string | null;
  /** 在 plugins 数组中的下标。 */
  index: number;
  errorCode: string;
  message: string;
}

export interface PluginStoreSalvage {
  /** 仅包含通过 storedPluginSchema 的记录。 */
  data: PluginStoreData;
  unsupported: UnsupportedStoredPlugin[];
}

/** Best-effort manifest field read for an unparsed stored record; never throws. */
function readStoredManifestField(
  entry: unknown,
  field: "id" | "apiVersion",
): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const manifest = (entry as { manifest?: unknown }).manifest;
  if (typeof manifest !== "object" || manifest === null) return null;
  const value = (manifest as Record<string, unknown>)[field];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * 逐条抢救插件存储。
 * 顶层结构可识别（schemaVersion 0 + plugins 数组）时，保留通过
 * storedPluginSchema 的记录，并把其余记录作为不可用项返回；
 * 顶层不可识别时返回 null——不猜测、不迁移。
 */
export function salvagePluginStoreData(
  input: unknown,
): PluginStoreSalvage | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as { schemaVersion?: unknown; plugins?: unknown };
  if (record.schemaVersion !== PLUGIN_STORE_SCHEMA_VERSION) return null;
  if (!Array.isArray(record.plugins)) return null;
  const plugins: StoredPlugin[] = [];
  const unsupported: UnsupportedStoredPlugin[] = [];
  record.plugins.forEach((entry, index) => {
    const parsed = storedPluginSchema.safeParse(entry);
    if (parsed.success) {
      plugins.push(parsed.data);
      return;
    }
    const apiVersion = readStoredManifestField(entry, "apiVersion");
    unsupported.push({
      pluginId: readStoredManifestField(entry, "id"),
      index,
      errorCode:
        apiVersion !== null && apiVersion !== PLUGIN_API_VERSION
          ? "PLUGIN_VERSION_INCOMPATIBLE"
          : "PLUGIN_STORE_SCHEMA_INVALID",
      message: parsed.error.message,
    });
  });
  return {
    data: { schemaVersion: PLUGIN_STORE_SCHEMA_VERSION, plugins },
    unsupported,
  };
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

/** 插件存储 Port：实现由各平台 composition root / 主进程 / 扩展宿主提供。 */
export interface PluginStorePort {
  load(): Promise<Result<PluginStoreData>>;
  save(data: PluginStoreData): Promise<Result<void>>;
  /** 诊断存储中无法解析的插件记录（只读）；未实现表示该存储不支持清理。 */
  inspectUnsupported?(): Promise<Result<readonly UnsupportedStoredPlugin[]>>;
  /** 删除无法解析的记录并保留其余记录；未实现表示该存储不支持清理。 */
  cleanupUnsupported?(): Promise<Result<{ removed: number }>>;
}

/** Keep retired version-zero records verbatim until the user removes them. */
export function separateRetired(input: unknown, fileIndex = false) {
  const retired: unknown[] = [];
  if (
    !input ||
    typeof input !== "object" ||
    !("schemaVersion" in input) ||
    input.schemaVersion !== 0 ||
    !("plugins" in input) ||
    !Array.isArray(input.plugins)
  )
    return { active: input, retired };
  const plugins = input.plugins.filter((record: unknown) => {
    if (!record || typeof record !== "object" || !("manifest" in record))
      return true;
    const manifest = record.manifest;
    if (
      !manifest ||
      typeof manifest !== "object" ||
      !("apiVersion" in manifest) ||
      manifest.apiVersion !== "0.0"
    )
      return true;
    const contributions =
      "contributes" in manifest ? manifest.contributes : null;
    const retiredView =
      !!contributions &&
      typeof contributions === "object" &&
      ("tools" in contributions ||
        "settings" in contributions ||
        ("panels" in contributions &&
          Array.isArray(contributions.panels) &&
          contributions.panels.some(
            (item) => item && typeof item === "object" && "titleKey" in item,
          )));
    const oldFile =
      fileIndex &&
      "entryFile" in record &&
      typeof record.entryFile === "string" &&
      /^[a-f0-9]{64}\.mjs$/.test(record.entryFile);
    if (!retiredView && !("entrySource" in record) && !oldFile) return true;
    retired.push(record);
    return false;
  });
  return { active: { ...input, plugins }, retired };
}
