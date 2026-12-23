/**
 * 首屏主题前置脚本（消除模块脚本执行前的白帧）。
 *
 * ## 为什么需要它
 * `main.tsx` 的 React 首帧要等模块下载并执行后才出现；在此之前浏览器只有 `index.html`
 * 与 CSS，若主题要等模块才写入 `<html data-mamep-theme>`，深色用户会先看到一帧明亮背景。
 *
 * 本脚本是 `<head>` 中的同步经典脚本，早于模块脚本与样式表的应用，只做一件事：把首屏主题
 * 写入 `<html data-mamep-theme>`，让 `index.css` 中的 `--mamep-bg-app` 立即生效。
 *
 * ## 规则（与 `boot-preferences.ts` 的 `resolveBootPreferences` 严格一致）
 * 1. 宿主标记 `data-mamep-host-theme`（仅 VSCode Webview 生产 HTML 写入）存在且合法 → 采用；
 * 2. 否则读取 `localStorage` 启动缓存：版本、主题、语言、主题色字段须全部合法，整份缓存才有效；
 * 3. 其余情况（缺失 / 损坏 / 存储不可读 / 字段非法）→ 默认 `light`。
 *
 * 第 2 点里的字段校验与 `parseBootPreferences` 逐条对应：只校验主题会在缓存其他字段损坏时
 * 画出深色，随后 React 因缓存整体无效改回明亮，产生新的跳变。因此这里必须同样整份校验。
 * 单测（`boot-theme-script.test.ts`）用同一组输入比对脚本结果与 TS 解析结果，防止漂移。
 *
 * ## 约束
 * - 脚本是**固定字符串**，构建期由 `vite.config.ts` 注入 `<head>` 并计算 SHA-256 写入 CSP
 *   `script-src`；任何改动都会改变 hash，必须经构建产物校验（不能放宽为 `unsafe-inline`）。
 * - 不写入任何存储，不抛出异常（所有访问都在 try 中），不依赖 DOM 之外的全局对象。
 * - 只负责首屏背景主题；语言、主题色仍由 `hydrateBootPreferences` 在 React 渲染前设置。
 */
import {
  BOOT_DEFAULT_THEME,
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
  const defaultTheme = JSON.stringify(BOOT_DEFAULT_THEME);
  return `(function () {
  var root = document.documentElement;
  var theme = ${defaultTheme};
  var hostTheme = root.getAttribute(${hostAttribute});
  if (hostTheme === "light" || hostTheme === "dark") {
    theme = hostTheme;
  } else {
    try {
      var data = JSON.parse(localStorage.getItem(${key}));
      if (
        data !== null &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        data.version === ${BOOT_PREFERENCES_VERSION} &&
        (data.theme === "light" || data.theme === "dark") &&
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
      // 缓存缺失 / 损坏 / 存储被禁用：沿用默认主题。
    }
  }
  root.setAttribute("data-mamep-theme", theme);
})();`;
}
