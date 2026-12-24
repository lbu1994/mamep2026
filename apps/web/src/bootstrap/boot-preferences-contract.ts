/**
 * 首屏偏好的**纯常量契约**（不依赖 DOM / Store / i18n）。
 *
 * 独立成文件的原因：`<head>` 前置脚本（`boot-theme-script.ts`）由 `vite.config.ts` 在 Node 环境中
 * 导入以生成源码与 CSP hash，该环境没有 DOM 类型。前置脚本只能依赖这里的常量，不能间接导入
 * `boot-preferences.ts`（其中有 `document` / `localStorage` 访问）。
 *
 * `boot-preferences.ts` 重新导出这些常量，业务代码的导入路径保持不变。修改键名、版本或宿主属性名时，
 * 必须同时检查前置脚本与 VSCode 扩展（`apps/vscode-extension/src/webview/host-theme.ts`）。
 */

/** 缓存键（`localStorage`）。 */
export const BOOT_PREFERENCES_KEY = "mamep:preferences";

/** 载荷版本：结构变更时递增，旧版本一律视为无效（退回默认值）。 */
export const BOOT_PREFERENCES_VERSION = 0;

export const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

/** The editor supplies the system theme in automatic mode. */
export const HOST_THEME_ATTRIBUTE = "data-mamep-host-theme";

/** `HOST_THEME_ATTRIBUTE` 对应的 `dataset` 键（驼峰形式）。 */
export const HOST_THEME_DATASET_KEY = "mamepHostTheme";
