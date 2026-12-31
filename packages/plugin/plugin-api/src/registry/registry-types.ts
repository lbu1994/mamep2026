import { createMamepError, fail, type RequestRoute } from "@mamep2026/domain";
import type { PluginResource } from "../resources/resources";
import { type PluginAuthorization } from "../permissions/authorization";
import { declarations } from "../contracts/declarations";
import type { PluginIntegrity } from "../manifest/plugin-package";
import type { PluginApproval } from "../permissions/plugin-approval";
import type { UnsupportedStoredPlugin } from "../persistence/plugin-store";
import { type PluginCommand } from "../contributions/builtin-contribution-points";
import { type PluginManifest } from "../manifest/manifest";
import { type PermissionId } from "../permissions/permissions";
import { ContributionPointRegistry } from "../contributions/contributions";
import { type PluginExecutionMode } from "../persistence/plugin-store";
import {
  type PluginLifecycleState,
  type PluginRemoteRuntime,
  type PluginRuntime,
  type PluginSyncRegistries,
  type PluginHostSyncRegistries,
} from "../runtime/lifecycle";
import { type PluginCommunicationApi } from "../communication/plugin-communication-api";

export function messageKeyForPlugin(manifest: PluginManifest, key: string): string {
  return manifest.translations && Object.hasOwn(manifest.translations["en-US"], key)
    ? `plugin-${encodeURIComponent(manifest.id)}:${key}`
    : key;
}

/** 插件来源：builtin=内置（随应用构建，不持久化）；installed=用户安装（持久化）。 */
export type PluginSource = "builtin" | "installed";

export interface PluginLoadError {
  pluginId: string | null;
  errorCode: string;
  message: string;
}

/** Compare diagnostics without depending on array identity (avoids redundant renders). */
export function sameUnsupportedStoredPlugins(
  a: readonly UnsupportedStoredPlugin[],
  b: readonly UnsupportedStoredPlugin[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      item.pluginId === other.pluginId &&
      item.index === other.index &&
      item.errorCode === other.errorCode &&
      item.message === other.message
    );
  });
}

export type PluginRegistryEvent =
  | { type: "host-state-changed" }
  | { type: "unsupported-plugins-changed" }
  | { type: "registered"; pluginId: string }
  | { type: "enabled-changed"; pluginId: string; enabled: boolean }
  | { type: "lifecycle-changed"; pluginId: string; state: PluginLifecycleState }
  | { type: "unregistered"; pluginId: string };

/** 卸载错误码。 */
export const PLUGIN_NOT_FOUND = "PLUGIN_NOT_FOUND";

export const PLUGIN_BUILTIN_NOT_REMOVABLE = "PLUGIN_BUILTIN_NOT_REMOVABLE";

/** 工具栏动作错误码（插件外部化）：插件未声明/无法处理该动作。 */
export const PLUGIN_ACTION_NOT_HANDLED = "PLUGIN_ACTION_NOT_HANDLED";

export interface PluginRegistryOptions {
  simulationOnly?: boolean;
  /** 贡献点注册表：未提供则跳过 contributes 校验与聚合。 */
  contributionRegistry?: ContributionPointRegistry;
  /** 插件通信面：未提供则使用「无会话」兜底（返回能力错误）。 */
  communicationApi?: PluginCommunicationApi;
  /**
   * 按插件 id 动态构造通信面（插件外部化）：同进程 runtime 的 ctx.communication
   * 按 pluginId 绑定，经统一调度器记录来源插件；优先于 communicationApi。
   */
  communicationApiFactory?: (
    pluginId: string,
    authorization: PluginAuthorization,
    route?: RequestRoute,
  ) => PluginCommunicationApi;
  /**
   * 同步贡献注册面：插件 `activate(ctx)` 经 `ctx.registries` 注册
   * codec/dataType/addressTransform。未提供则用「不可用」兜底（注册返回能力错误）。
   */
  syncRegistries?: PluginHostSyncRegistries;
  executionPlatform?: "web" | "node" | ((manifest: PluginManifest) => "web" | "node");
  commandAvailable?: () => boolean;
  supportsCapability?: (id: string) => boolean;
}

/** 同步注册面不可用时的兜底（未注入注册表的宿主 / 测试）。 */
export function createUnavailableSyncRegistries(): PluginHostSyncRegistries & PluginSyncRegistries {
  const unavailable = () =>
    fail(
      createMamepError({
        code: "PLUGIN_SYNC_REGISTRY_UNAVAILABLE",
        category: "capability",
        userMessageKey: "errors.pluginRuntimeNotAvailable",
        technicalMessage: "plugin sync registries are not available on this host",
      }),
    );
  return {
    protocol: {
      registerPdu: unavailable,
      registerFrame: unavailable,
      list: () => [],
    },
    codec: { register: unavailable, list: () => [] },
    createCodecScope: () => ({
      register: unavailable,
      list: () => [],
      dispose: () => {},
    }),
    dataType: {
      remove: () => {},
      register: unavailable,
      get: () => undefined,
      list: () => [],
    },
    addressTransform: {
      remove: () => {},
      register: unavailable,
      get: () => undefined,
      list: () => [],
    },
    addressAlias: {
      remove: () => {},
      register: unavailable,
      get: () => undefined,
      list: () => [],
    },
  };
}

export interface RegisteredPlugin {
  /** 随注册实例失效，避免每个工具事件和表格渲染重复解析清单。 */
  commands: readonly PluginCommand[];

  declared: ReturnType<typeof declarations>;
  manifest: PluginManifest;
  enabled: boolean;
  source: PluginSource;
  runtime: PluginRuntime | undefined;
  /** 隔离线程运行时：installed 第三方插件 entry 在此执行。 */
  remoteRuntime: PluginRemoteRuntime | undefined;
  /** 插件资源（installed 可执行插件持久化用；纯清单插件为 null）。 */
  resources: PluginResource[] | null;
  integrity: PluginIntegrity | undefined;
  /** 执行模式：随快照持久化，重启后据此重建执行面；无执行面时为 undefined。 */
  executionMode: PluginExecutionMode | undefined;
  lifecycleState: PluginLifecycleState;
  approval: PluginApproval | undefined;
  grantedPermissions: readonly PermissionId[];
  generation: object;
  syncRegistries?: PluginSyncRegistries;
  registeredIds?: {
    tables: Set<string>;
    protocols: Set<string>;
    dataTypes: Set<string>;
    transforms: Set<string>;
    addressAliases: Set<string>;
  };
  publishRegistrations?: () => void;
  revokeListeners: Set<() => void>;
  stopping?: Promise<void>;
  disposing?: Promise<void>;
  activation?: Promise<void>;
}
