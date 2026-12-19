/**
 * Help/关于页签（PRD §8.3「完整用户帮助」）。
 *
 * 设置模态框内的 Tabs：按主题分页展示完整帮助正文；
 * 复用的 markdown 渲染（renderMarkdown）与已有组件：
 * - 键盘快捷键 → KeyboardShortcutsTable；
 * - 插件文档 → DocumentationPanel（文档/寄存器手册贡献点）。
 *
 * 独立成文件（react-refresh only-export-components），由设置模态框按需加载。
 */
import { useTranslation } from "react-i18next";
import Tabs, { type TabsProps } from "antd/es/tabs";
import type { ReactNode } from "react";
import type { Contribution } from "@mamep2026/plugin-api/host";
import { KeyboardShortcutsTable } from "../../shared/keyboard/KeyboardShortcutsTable";
import { DocumentationPanel } from "./DocumentationPanel";
import {
  renderMarkdown,
  type DocumentationContribution,
} from "./documentation-markdown";
import { resolveHelpContent, type HelpTabId } from "./help-content";
import { useLayoutQuery } from "../../shared/layout/breakpoints";

/** 动态正文页（标题走 i18n，正文按语言解析 markdown）。 */
const CONTENT_TABS: ReadonlyArray<{
  key: string;
  tabId: HelpTabId;
  i18nKey: string;
}> = [
  {
    key: "getting-started",
    tabId: "getting-started",
    i18nKey: "help.tabGettingStarted",
  },
  { key: "connection", tabId: "connection", i18nKey: "help.tabConnection" },
  {
    key: "register-table",
    tabId: "register-table",
    i18nKey: "help.tabRegisterTable",
  },
  { key: "read-write", tabId: "read-write", i18nKey: "help.tabReadWrite" },
  { key: "workspace", tabId: "workspace", i18nKey: "help.tabWorkspace" },
  {
    key: "settings-theme",
    tabId: "settings-theme",
    i18nKey: "help.tabSettings",
  },
  { key: "plugins", tabId: "plugins", i18nKey: "help.tabPlugins" },
] as const;

export function HelpTabs({
  documentationContributions,
}: {
  documentationContributions: readonly Contribution<DocumentationContribution>[];
}): ReactNode {
  const { t, i18n } = useTranslation();
  const compact = useLayoutQuery("(max-width: 640px)");

  const items: TabsProps["items"] = [
    ...CONTENT_TABS.map(({ key, tabId, i18nKey }) => ({
      key,
      label: t(i18nKey),
      children: renderMarkdown(resolveHelpContent(tabId, i18n.language)),
    })),
    {
      key: "shortcuts",
      label: t("help.tabShortcuts"),
      children: <KeyboardShortcutsTable />,
    },
    ...(documentationContributions.length > 0
      ? [
          {
            key: "plugin-docs",
            label: t("help.tabPluginDocs"),
            children: (
              <DocumentationPanel
                contributions={documentationContributions}
                titleResolver={(key, fallback) =>
                  i18n.exists(key) ? t(key) : fallback
                }
              />
            ),
          },
        ]
      : []),
    {
      key: "about",
      label: t("settings.platformSupport"),
      children: renderMarkdown(resolveHelpContent("about", i18n.language)),
    },
  ];

  return (
    <Tabs
      className="help-topics"
      classNames={{ content: "help-topic" }}
      tabPlacement={compact ? "top" : "start"}
      tabBarGutter={4}
      defaultActiveKey="getting-started"
      items={items}
    />
  );
}
