import { menuComponents } from "@mamep2026/ui-theme/menu-theme";
import { createRoot } from "react-dom/client";
import { ConfigProvider, theme, App } from "antd";
import zhCN from "antd/es/locale/zh_CN";
import enUS from "antd/es/locale/en_US";
import type { PluginPageContext } from "@mamep2026/plugin-sdk";
import type { ReactNode } from "react";

export function renderPage(
  element: HTMLElement,
  context: PluginPageContext,
  render: () => ReactNode,
) {
  const root = createRoot(element);
  function refresh() {
    const { mode, colors, fontFamily, fontSize } = context.env.theme;
    document.documentElement.lang = context.env.language;
    const style = element.style;
    style.setProperty("--mamep-bg-app", colors.background);
    style.setProperty("--mamep-bg-panel", colors.surface);
    style.setProperty("--mamep-bg-elevated", colors.elevated);
    style.setProperty("--mamep-border-region", colors.border);
    style.setProperty("--mamep-radius-region", "8px");
    style.setProperty("--mamep-font-mono", "Consolas, monospace");
    style.setProperty("--mamep-accent-ink", colors.primary);
    style.background = colors.background;
    root.render(
      <ConfigProvider
        locale={context.env.language.startsWith("zh") ? zhCN : enUS}
        theme={{
          cssVar: { key: "plugin" },
          algorithm:
            mode === "dark" ? theme.darkAlgorithm : theme.defaultAlgorithm,
          components: menuComponents,
          token: {
            fontFamily,
            fontSize,
            colorPrimary: colors.primary,
            colorText: colors.text,
            colorTextSecondary: colors.textSecondary,
            colorTextDisabled: colors.disabled,
            colorBgElevated: colors.elevated,
            colorBorderSecondary: colors.divider,
            colorError: colors.error,
            colorBgLayout: colors.background,
            colorBgContainer: colors.surface,
            colorBorder: colors.border,
          },
        }}
      >
        <App style={{ height: "100%" }}>{render()}</App>
      </ConfigProvider>,
    );
  }
  const subscriptions = [
    context.env.onDidChangeTheme(refresh),
    context.env.onDidChangeLanguage(refresh),
    context.lifecycle.onDidShow(refresh),
    context.lifecycle.onDidHide(refresh),
  ];
  refresh();
  return {
    dispose() {
      for (const subscription of subscriptions) subscription.dispose();
      root.unmount();
    },
  };
}
