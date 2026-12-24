import { resolveTheme, type ResolvedTheme } from "@mamep2026/domain";
import { environmentLanguage, systemTheme } from "./environment";
import { initI18n, useAppStore } from "@mamep2026/ui/runtime";
import {
  applyBootPreferencesToDocument,
  preferencesFromState,
  readBootPreferences,
  readHostTheme,
  DEFAULT_BOOT_PREFERENCES,
  resolveBootStorage,
  resolveDocumentElement,
  writeBootPreferences,
  type BootPreferences,
  type BootPreferencesDocument,
  type BootPreferencesStorage,
} from "./boot-preferences";

export interface HydrateBootPreferencesDeps {
  /** 存储（默认 `resolveBootStorage()`；显式传 null = 不使用缓存）。 */
  storage?: BootPreferencesStorage | null;
  /** 写 store 偏好（默认 `applyBootPreferencesToStore`）。 */
  setPreferences?: (preferences: BootPreferences) => void;
  /** 初始化 i18n（默认 `@mamep2026/ui` 的 `initI18n`）。 */
  initI18n?: (language: BootPreferences["language"]) => void;
  /** `<html>` 标记目标（默认 `document.documentElement`）。 */
  documentElement?: BootPreferencesDocument | null;
}

/**
 * 把首屏偏好写进 store。
 *
 * 语言必须同时落到 `workspace.preferences.language`，避免 MamepApp 的 `<html lang>`
 * effect 在正式工作区加载前把刚恢复的语言覆盖回默认值。
 */
export function applyBootPreferencesToStore(
  preferences: BootPreferences,
  system: ResolvedTheme,
): void {
  useAppStore.setState((state) => ({
    theme: resolveTheme(preferences.theme, system),
    systemTheme: system,
    themePrimary: preferences.themePrimary,
    themeColorSeed: preferences.themePrimarySeed,
    workspace: {
      ...state.workspace,
      preferences: {
        ...state.workspace.preferences,
        theme: preferences.theme,
        language: preferences.language,
        textSize: preferences.textSize,
        themePrimary: preferences.themePrimary,
      },
    },
  }));
}

/** Apply the saved choice using the current system colors before React renders. */
export function hydrateBootPreferences(
  deps: HydrateBootPreferencesDeps = {},
): BootPreferences {
  const storage =
    deps.storage === undefined ? resolveBootStorage() : deps.storage;
  const documentElement =
    deps.documentElement === undefined
      ? resolveDocumentElement()
      : deps.documentElement;
  const system = readHostTheme(documentElement) ?? systemTheme();
  const preferences = readBootPreferences(storage) ?? {
    ...DEFAULT_BOOT_PREFERENCES,
    language: environmentLanguage(documentElement?.dataset),
  };
  if (deps.setPreferences) deps.setPreferences(preferences);
  else applyBootPreferencesToStore(preferences, system);
  (deps.initI18n ?? initI18n)(preferences.language);
  applyBootPreferencesToDocument(preferences, system, documentElement);
  return preferences;
}

/** 订阅正式 Store 偏好变化并写回启动缓存。 */
export function installPreferencesCache(
  storage: BootPreferencesStorage | null = resolveBootStorage(),
): () => void {
  return useAppStore.subscribe((state, prevState) => {
    const next = preferencesFromState(state);
    const prev = preferencesFromState(prevState);
    if (
      !(state.loaded && !prevState.loaded) &&
      next.theme === prev.theme &&
      next.textSize === prev.textSize &&
      next.themePrimary === prev.themePrimary &&
      next.themePrimarySeed === prev.themePrimarySeed &&
      next.language === prev.language
    ) {
      return;
    }
    writeBootPreferences(next, storage);
  });
}

/** 完整 App 模块就绪后、首次 render 前启动 Host 装配状态。 */
export function beginHostAssembly(): void {
  useAppStore.setState({ hostStatus: "assembling" });
}
