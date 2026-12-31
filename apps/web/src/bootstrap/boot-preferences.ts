/** The synchronous cache supplies the first render until the workspace loads. */
import { resolveTheme, type Workspace, type ResolvedTheme, type ThemePreference } from "@mamep2026/domain";
import { isSimulationPage } from "../platform/simulation-mode";
import type { AppLanguage } from "@mamep2026/ui/runtime";
import {
  BOOT_PREFERENCES_KEY,
  BOOT_PREFERENCES_VERSION,
  HOST_THEME_ATTRIBUTE,
  HOST_THEME_DATASET_KEY,
} from "./boot-preferences-contract";

// 纯常量在 contract 模块（供 Node 侧的前置脚本生成器使用）；此处重新导出以保持导入路径不变。
export {
  BOOT_PREFERENCES_KEY,
  BOOT_PREFERENCES_VERSION,
  HOST_THEME_ATTRIBUTE,
  HOST_THEME_DATASET_KEY,
};

export type BootTheme = ResolvedTheme;

/** 首屏需要应用的偏好（工作区 `preferences` 的启动子集）。 */
export interface BootPreferences {
  textSize?: Workspace["preferences"]["textSize"];
  theme: ThemePreference;
  /** 所选主题色预设：null=内置默认蓝；插件色 = `<pluginId>:<colorId>`。 */
  themePrimary: string | null;
  /**
   * `themePrimary` 上次**解析出**的主色（种子）：插件贡献晚于首帧到达，首帧用它
   * 过渡着色，避免「插件主题色先默认蓝再变插件色」。旧缓存无此字段 → null。
   */
  themePrimarySeed: string | null;
  language: AppLanguage;
}

export const DEFAULT_BOOT_PREFERENCES: BootPreferences = {
  theme: "auto",
  themePrimary: null,
  themePrimarySeed: null,
  language: "en-US",
};

/** 同步存储面（`window.localStorage` 结构兼容；测试注入假实现）。 */
export interface BootPreferencesStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** `<html>` 上与偏好有关的标记面（结构类型：便于 node 环境单测注入）。 */
export interface BootPreferencesDocument {
  lang: string;
  dataset: Record<string, string | undefined>;
}

/** 取 `localStorage`；不可用（无 DOM / 隐私模式 / 被策略禁用）返回 null。 */
export function resolveBootStorage(): BootPreferencesStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // 访问 localStorage 属性本身在部分环境下会抛 SecurityError。
    return null;
  }
}

/** 取 `<html>`；无 DOM（node 环境）或访问失败返回 null。 */
export function resolveDocumentElement(): BootPreferencesDocument | null {
  try {
    return typeof document === "undefined" ? null : document.documentElement;
  } catch {
    return null;
  }
}

/** 读取宿主主题标记；缺失或非法值 → null（表示沿用缓存偏好）。 */
export function readHostTheme(
  documentElement: BootPreferencesDocument | null,
): BootTheme | null {
  const value = documentElement?.dataset[HOST_THEME_DATASET_KEY];
  return value === "light" || value === "dark" ? value : null;
}

/** 解析缓存载荷（纯函数）：任何不合法输入返回 null，绝不抛出。 */
export function parseBootPreferences(
  raw: string | null,
): BootPreferences | null {
  if (raw === null || raw === "") return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  const record = data as Record<string, unknown>;
  if (record.version !== BOOT_PREFERENCES_VERSION) return null;
  const { theme, language, themePrimary, textSize } = record;
  if (textSize !== undefined && textSize !== "compact" &&
      textSize !== "standard" && textSize !== "large") return null;
  if (theme !== "auto" && theme !== "light" && theme !== "dark") return null;
  if (language !== "en-US" && language !== "zh-CN") return null;
  if (themePrimary !== null && typeof themePrimary !== "string") return null;
  // 可选字段（旧缓存缺失 → null）：上次解析出的主色种子。
  const themePrimarySeed = record.themePrimarySeed ?? null;
  if (themePrimarySeed !== null && typeof themePrimarySeed !== "string") {
    return null;
  }
  return { theme, themePrimary, themePrimarySeed, language, textSize };
}

function cacheKey() {
  return isSimulationPage()
    ? BOOT_PREFERENCES_KEY + ":simulation"
    : BOOT_PREFERENCES_KEY;
}
/** 读取缓存（缺失 / 损坏 / storage 抛错 → null）。 */
export function readBootPreferences(
  storage: BootPreferencesStorage | null = resolveBootStorage(),
): BootPreferences | null {
  if (storage === null) return null;
  try {
    return parseBootPreferences(
      storage.getItem(cacheKey()) ??
        (isSimulationPage() ? storage.getItem(BOOT_PREFERENCES_KEY) : null),
    );
  } catch {
    return null;
  }
}

/** 写回缓存（失败静默：不影响功能，下次刷新退回默认值）。 */
export function writeBootPreferences(
  preferences: BootPreferences,
  storage: BootPreferencesStorage | null = resolveBootStorage(),
): void {
  if (storage === null) return;
  try {
    storage.setItem(
      cacheKey(),
      JSON.stringify({
        version: BOOT_PREFERENCES_VERSION,
        theme: preferences.theme,
        textSize: preferences.textSize,
        themePrimary: preferences.themePrimary,
        themePrimarySeed: preferences.themePrimarySeed,
        language: preferences.language,
      }),
    );
  } catch {
    // best-effort（配额 / 被禁）。
  }
}

/** store 中与首屏偏好相关的字段（结构类型：便于单测注入）。 */
export interface BootPreferencesState {
  themePrimary: string | null;
  /** 上次解析出的主色种子（`MamepApp` 在插件就绪后回写）。 */
  themeColorSeed: string | null;
  workspace: { preferences: { theme: ThemePreference; language: AppLanguage; textSize?: BootPreferences["textSize"] } };
}

export function preferencesFromState(
  state: BootPreferencesState,
): BootPreferences {
  return {
    theme: state.workspace.preferences.theme,
    textSize: state.workspace.preferences.textSize,
    themePrimary: state.themePrimary,
    themePrimarySeed: state.themeColorSeed,
    language: state.workspace.preferences.language,
  };
}

/** 把缓存偏好同步落到文档根（不依赖 React / Store / i18n）。 */
export function applyBootPreferencesToDocument(
  preferences: BootPreferences,
  system: ResolvedTheme,
  documentElement: BootPreferencesDocument | null = resolveDocumentElement(),
): void {
  if (documentElement === null) return;
  documentElement.dataset.mamepTheme = resolveTheme(preferences.theme, system);
  documentElement.lang = preferences.language;
}
