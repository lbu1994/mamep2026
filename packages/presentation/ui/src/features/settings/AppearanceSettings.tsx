import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Segmented from "antd/es/segmented";
import Select from "antd/es/select";
import Typography from "antd/es/typography";
import { getAntdDefaultBrandColors } from "@mamep2026/ui-theme";
import type { AppHost } from "../../host/host";
import { useAppStore } from "../../state/app-store";
import { usePluginContributions } from "../plugin/use-contributions";
import {
  buildThemeColorOptions,
  DEFAULT_THEME_COLOR_ID,
  themeColorTitle,
  type ThemeContribution,
} from "../plugin/theme-contributions";

function themeColorOptionLabel(title: string, color: string): ReactNode {
  return (
    <span className="settings-theme-option">
      <span
        className="settings-theme-option__swatch"
        aria-hidden="true"
        style={{ backgroundColor: color }}
      />
      <span>{title}</span>
    </span>
  );
}

export function AppearanceSettings({ host }: { host: AppHost | null }) {
  const { t, i18n } = useTranslation();
  const textSize = useAppStore((s) => s.workspace.preferences.textSize ?? "standard");
  const setTextSize = useAppStore((s) => s.setTextSize);
  const theme = useAppStore((s) => s.theme);
  const preference = useAppStore((s) => s.workspace.preferences.theme);
  const defaultBlue = useMemo(() => getAntdDefaultBrandColors(theme === "dark").colorPrimary, [theme]);
  const setTheme = useAppStore((s) => s.setTheme);
  const themePrimary = useAppStore((s) => s.themePrimary);
  const setThemePrimary = useAppStore((s) => s.setThemePrimary);
  const currentLanguage = useAppStore((s) => s.workspace.preferences.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const themeContributions = usePluginContributions<ThemeContribution>(
    host,
    "themes",
  );
  const themeColorOptions = useMemo(
    () => buildThemeColorOptions(themeContributions),
    [themeContributions],
  );
  return (
    <div className="settings-fields settings-appearance">
      <div className="settings-field">
        <Typography.Text>{t("settings.theme")}</Typography.Text>
        <Segmented<typeof preference>
          aria-label={t("settings.theme")}
          value={preference}
          onChange={setTheme}
          options={[
            { value: "auto", label: t("settings.themeAuto"), title: "" },
            { value: "light", label: t("settings.themeLight"), title: "" },
            { value: "dark", label: t("settings.themeDark"), title: "" },
          ]}
        />
      </div>
      <div className="settings-field">
        <Typography.Text>{t("settings.themeColor")}</Typography.Text>
        <Select
          classNames={{ popup: { root: "settings-select-popup" } }}
          aria-label={t("settings.themeColor")}
          value={themePrimary ?? DEFAULT_THEME_COLOR_ID}
          onChange={(value) =>
            setThemePrimary(value === DEFAULT_THEME_COLOR_ID ? null : value)
          }
          options={[
            {
              value: DEFAULT_THEME_COLOR_ID,
              label: themeColorOptionLabel(t("settings.themeColorDefault"), defaultBlue),
            },
            ...themeColorOptions.map((option) => ({
              value: option.id,
              label: themeColorOptionLabel(
                themeColorTitle(option, i18n.language, t),
                option.colorPrimary,
              ),
            })),
          ]}
        />
      </div>
      <div className="settings-field settings-field--size">
        <Typography.Text>{t("settings.textSize")}</Typography.Text>
        <Segmented<typeof textSize>
          aria-label={t("settings.textSize")}
          value={textSize}
          onChange={setTextSize}
          options={[
            { value: "compact", label: t("settings.textCompact") },
            { value: "standard", label: t("settings.textStandard") },
            { value: "large", label: t("settings.textLarge") },
          ]}
        />
      </div>
      <div className="settings-field">
        <Typography.Text>{t("settings.language")}</Typography.Text>
        <Select<"en-US" | "zh-CN">
          classNames={{ popup: { root: "settings-select-popup" } }}
          data-testid="settings-language-select"
          aria-label={t("settings.language")}
          title=""
          value={currentLanguage}
          onChange={(language) => {
            setLanguage(language);
            void i18n.changeLanguage(language);
          }}
          options={[
            { value: "en-US", label: "English" },
            { value: "zh-CN", label: "中文" },
          ]}
        />
      </div>
    </div>
  );
}
