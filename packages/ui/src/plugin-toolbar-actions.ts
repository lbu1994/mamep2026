/**
 * 插件工具栏动作执行（插件外部化）。
 * 连接后将动作交给对应注册实例，展示插件返回的用户文案和错误码。
 */
import type { RequestRoute } from "@mamep2026/domain";
import type { ApplicationMessage } from "@mamep2026/logging";
import type { CommunicationHost, PluginHost } from "./host";

export interface PluginToolbarActionDeps {
  appendMessage: (message: ApplicationMessage) => void;
  invocation?: { sheetType: string; confirmed: boolean; route?: RequestRoute };
}

/**
 * 执行插件工具栏动作（经 PluginRegistry 委托插件同进程 runtime）。
 * 前置：已连接（否则提示）；确认流程由 UI 层按贡献点 confirmKey 处理（此处不重复）。
 */
export async function runPluginToolbarAction(
  host: CommunicationHost & PluginHost,
  pluginId: string,
  actionId: string,
  deps: PluginToolbarActionDeps,
): Promise<void> {
  if (host.getConnectionState() !== "connected") {
    deps.appendMessage({
      timestamp: Date.now(),
      level: "warning",
      messageKey: "errors.notConnected",
      params: {},
      detail: null,
    });
    return;
  }
  const result = await host.pluginRegistry.invokeToolbarAction(
    pluginId,
    actionId,
    ...(deps.invocation ? [deps.invocation] : []),
  );
  if (result.ok) {
    deps.appendMessage({
      timestamp: Date.now(),
      level: "info",
      messageKey: "plugins.actionSucceeded",
      params: {},
      detail: null,
    });
  } else {
    deps.appendMessage({
      timestamp: Date.now(),
      level: "error",
      messageKey: result.error.userMessageKey,
      params: { detail: result.error.code },
      detail: result.error.technicalMessage || result.error.code,
    });
  }
}
