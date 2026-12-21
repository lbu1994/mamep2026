import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import { enCommon } from "./en-US/common";
import { enConnection } from "./en-US/connection";
import { enCsv } from "./en-US/csv";
import { enTable } from "./en-US/table";
import { enPanel } from "./en-US/panel";
import { enPlugins } from "./en-US/plugins";
import { enSettings } from "./en-US/settings";
import { enWorkspace } from "./en-US/workspace";
import { enErrors } from "./en-US/errors";
import { zhCommon } from "./zh-CN/common";
import { zhConnection } from "./zh-CN/connection";
import { zhCsv } from "./zh-CN/csv";
import { zhTable } from "./zh-CN/table";
import { zhPanel } from "./zh-CN/panel";
import { zhPlugins } from "./zh-CN/plugins";
import { zhSettings } from "./zh-CN/settings";
import { zhWorkspace } from "./zh-CN/workspace";
import { zhErrors } from "./zh-CN/errors";

export const en = {
  ...enCommon,
  ...enConnection,
  ...enCsv,
  ...enTable,
  ...enPanel,
  ...enPlugins,
  ...enSettings,
  ...enWorkspace,
  ...enErrors,
};

export type TranslationResources = typeof en;

export const zh: TranslationResources = {
  ...zhCommon,
  ...zhConnection,
  ...zhCsv,
  ...zhTable,
  ...zhPanel,
  ...zhPlugins,
  ...zhSettings,
  ...zhWorkspace,
  ...zhErrors,
};

export const i18nResources = {
  "en-US": { translation: en },
  "zh-CN": { translation: zh },
};

/** 界面支持的语言（与 workspace.preferences.language 保持一致）。 */
export type AppLanguage = "en-US" | "zh-CN";

/**
 * 初始化 i18n。`language` 供组合根在**首屏渲染前**用持久化偏好初始化（刷新后
 * 首屏语言由 `apps/web/src/bootstrap/boot-preferences.ts` 提前 hydrate）；缺省 `en-US`。
 */
export function initI18n(language: AppLanguage = "en-US"): void {
  void i18next.use(initReactI18next).init({
    resources: i18nResources,
    lng: language,
    fallbackLng: "en-US",
    interpolation: { escapeValue: false },
  });
}

/** 应用界面语言（工作区加载/重置后恢复上次选择时调用）。 */
export function applyLanguage(lng: AppLanguage): void {
  if (i18next.language === lng) return;
  void i18next.changeLanguage(lng);
}
