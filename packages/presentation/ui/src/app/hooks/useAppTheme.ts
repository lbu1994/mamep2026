import { useMemo } from "react";
import { usePluginContributions } from "../../features/plugin/use-contributions";
import {
  findThemeColorOption,
  resolveThemeColorSeed,
  themeConfigForColorSeed,
  type ThemeContribution,
} from "../../features/plugin/theme-contributions";
import { theme as antdTheme } from "antd";
import { mergeThemeConfig, solidButtonColors } from "@mamep2026/ui-theme";
import { buildTheme } from "../theme";
import { useAppStore } from "../../state/app-store";
import type { useToolPages } from "./useToolPages";

export function useAppTheme(toolPagesModel: ReturnType<typeof useToolPages>) {
  const { host } = toolPagesModel;
  const textSize = useAppStore((s) => s.workspace.preferences.textSize ?? "standard");
  const theme = useAppStore((s) => s.theme);
  // 界面语言（持久化在 workspace.preferences.language）：同步到 <html lang>，见下方 effect。
  const language = useAppStore((s) => s.workspace.preferences.language);
  // 所选主题色预设：null=内置 Ant Design 默认蓝；插件色=`<pluginId>:<colorId>`；随工作区持久化。
  const themePrimary = useAppStore((s) => s.themePrimary);
  // 宿主完整主题（VSCode ui-theme 装配）；null=回退 buildTheme 两态。
  const themeConfig = useAppStore((s) =>
    s.workspace.preferences.theme === "auto" ? s.themeConfig : null,
  );
  // 插件主题贡献：此处仅用于解析所选预设（选项列表由 SettingsDrawer
  // 自行读取）；**不再自动应用**（插件层最高优先已移除）。
  const themeContributions = usePluginContributions<ThemeContribution>(host, "themes");
  // 首帧主色过渡：插件贡献晚于首帧到达，就绪前用启动缓存里上次解析出的色种子，
  // 避免「先默认蓝再变插件色」（解析规则见 resolveThemeColorSeed）。
  // 仅当用户选择插件主题色时，插件就绪才会影响主题解析。默认主题下不订阅
  // `pluginsReady`，避免插件恢复完成时让整个主界面和表格树无意义重渲染。
  const pluginThemeReady = useAppStore((s) => s.themePrimary === null || s.pluginsReady);
  const themeColorSeed = useAppStore((s) => s.themeColorSeed);
  const setThemeColorSeed = useAppStore((s) => s.setThemeColorSeed);
  // 装配链：base = VSCode 完整主题或 buildTheme 两态→
  // 用户所选预设（themePrimary 预设 ID；解析不到且插件已就绪 = 插件禁用/卸载 → 回退默认蓝）merge 覆盖。
  const baseThemeConfig = useMemo(
    () => themeConfig ?? buildTheme(theme === "dark"),
    [theme, themeConfig],
  );
  const selectedThemeColor =
    themePrimary === null ? null : findThemeColorOption(themeContributions, themePrimary);
  const colorSeed = resolveThemeColorSeed(selectedThemeColor?.colorPrimary ?? null, {
    themePrimary,
    pluginsReady: pluginThemeReady,
    cachedSeed: themeColorSeed,
  });
  const effectiveThemeConfig = useMemo(() => {
    const config = colorSeed === null
      ? baseThemeConfig
      : mergeThemeConfig(baseThemeConfig, themeConfigForColorSeed(colorSeed));
    const { colorPrimary } = antdTheme.getDesignToken(config);
    const fontSize = { compact: 13, standard: 14, large: 16 }[textSize];
    return mergeThemeConfig(config, {
      token: { fontSize },
      components: {
        Button: {
          ...solidButtonColors(colorPrimary),
          contentFontSizeSM: fontSize - 1,
        },
      },
    });
  }, [baseThemeConfig, colorSeed, textSize]);
  // 文档贡献：Help 弹窗渲染插件寄存器手册等。
  // （settings 贡献消费方已随 Settings 抽出到 SettingsDrawer 代码分割。）

  return {
    effectiveThemeConfig,
    useEditorColors: themeConfig !== null,
    theme,
    colorSeed,
    language,
    pluginThemeReady,
    selectedThemeColor,
    themeColorSeed,
    setThemeColorSeed,
  };
}
