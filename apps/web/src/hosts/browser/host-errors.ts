import { createMamepError } from "@mamep2026/domain";
import { PLUGIN_RUNTIME_NOT_AVAILABLE } from "@mamep2026/plugin-api/host";

/** 系统剪贴板不可用（无权限、非安全上下文等）时返回的结构化错误。 */
export function clipboardUnavailableError() {
  return createMamepError({
    code: "CLIPBOARD_UNAVAILABLE",
    category: "capability",
    severity: "warning",
    userMessageKey: "errors.clipboardUnavailable",
    technicalMessage: "system clipboard is not available in this context",
  });
}

/** 插件运行时不可用（无执行/无宿主桥）时返回的结构化能力错误。 */
export function pluginRuntimeUnavailableError() {
  return createMamepError({
    code: PLUGIN_RUNTIME_NOT_AVAILABLE,
    category: "plugin",
    userMessageKey: "errors.pluginRuntimeNotAvailable",
    technicalMessage: "plugin runtime is not available in this platform (Phase A)",
  });
}
