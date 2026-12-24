/** Keep cache validation in sync with parseBootPreferences. Vite hashes this script for CSP. */
import {
  DARK_MEDIA_QUERY,
  BOOT_PREFERENCES_KEY,
  BOOT_PREFERENCES_VERSION,
  HOST_THEME_ATTRIBUTE,
} from "./boot-preferences-contract.ts";

/**
 * 生成前置脚本源码（IIFE）。所有常量经 `JSON.stringify` 嵌入，避免引号转义问题。
 * 仅依赖 `boot-preferences-contract.ts`（无 DOM 依赖），因此可在 Node 构建配置中导入。
 */
export function buildBootThemeScript(): string {
  const key = JSON.stringify(BOOT_PREFERENCES_KEY);
  const hostAttribute = JSON.stringify(HOST_THEME_ATTRIBUTE);
  const query = JSON.stringify(DARK_MEDIA_QUERY);
  return `(function () {
  var root = document.documentElement;
  var theme = "auto";
  try {
    var data = JSON.parse(localStorage.getItem(${key}));
    if (
      data !== null &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      data.version === ${BOOT_PREFERENCES_VERSION} &&
      (data.theme === "auto" || data.theme === "light" || data.theme === "dark") &&
      (data.language === "en-US" || data.language === "zh-CN") &&
      (data.textSize === undefined || data.textSize === "compact" ||
        data.textSize === "standard" || data.textSize === "large") &&
      (data.themePrimary === null || typeof data.themePrimary === "string") &&
      (data.themePrimarySeed === undefined ||
        data.themePrimarySeed === null ||
        typeof data.themePrimarySeed === "string")
    ) {
      theme = data.theme;
    }
  } catch (error) {
    // A blocked or invalid cache leaves the page in automatic mode.
  }
  if (theme === "auto") {
    var host = root.getAttribute(${hostAttribute});
    theme = host === "light" || host === "dark" ? host :
      typeof matchMedia === "function" && matchMedia(${query}).matches ? "dark" : "light";
  }
  root.setAttribute("data-mamep-theme", theme);
})();`;
}
