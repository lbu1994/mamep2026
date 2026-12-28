/**
 * 模态框/抽屉的统一按需模块入口。
 *
 * 各个 Deferred 组件共享同一份 import promise，避免重复请求；模块仍只在实际打开
 * 对应入口时加载，不进入入口 modulepreload。
 */

let connectionSettingsModule:
  Promise<typeof import("../../features/connection/ConnectionSettingsModal")> | undefined;
let settingsDrawerModule:
  Promise<typeof import("../../features/settings/SettingsDrawer")> | undefined;
let workspaceImportModalModule:
  Promise<typeof import("../../features/workspace/WorkspaceImportModal")> | undefined;

export function loadConnectionSettingsModalModule(): Promise<
  typeof import("../../features/connection/ConnectionSettingsModal")
> {
  connectionSettingsModule ??= import("../../features/connection/ConnectionSettingsModal");
  return connectionSettingsModule;
}

export function loadSettingsDrawerModule(): Promise<
  typeof import("../../features/settings/SettingsDrawer")
> {
  settingsDrawerModule ??= import("../../features/settings/SettingsDrawer");
  return settingsDrawerModule;
}

export function loadWorkspaceImportModalModule(): Promise<
  typeof import("../../features/workspace/WorkspaceImportModal")
> {
  workspaceImportModalModule ??= import("../../features/workspace/WorkspaceImportModal");
  return workspaceImportModalModule;
}
