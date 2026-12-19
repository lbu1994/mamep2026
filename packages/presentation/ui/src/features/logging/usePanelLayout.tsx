import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { App as AntApp } from "antd";
import { theme } from "antd";
import { CloseCircleOutlined, InfoCircleOutlined, WarningOutlined } from "@ant-design/icons";
import { DEFAULT_BOTTOM_PANEL_HEIGHT } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { usePluginContributions } from "../plugin/use-contributions";
import { type PanelContribution } from "../plugin/plugin-contributions";
import type { BottomPanelProps } from "./BottomPanel";

export function usePanelLayout(props: BottomPanelProps) {
  const { variant = "docked", onMinHeightChange } = props;
  const { t, i18n } = useTranslation();
  const { message, modal } = AntApp.useApp();
  const { token } = theme.useToken();
  // 与 antd Listy 内部 itemHeight 同公式（listy 源码：fontHeight + itemPaddingBlock*2，
  // fontHeight = round(lineHeight * fontSizeMD)，默认 fontSizeMD === fontSize），
  // 通过 CSS 变量同步给 .log-row，保证虚拟列表行高与实测行高一致（滚动位置准确）。
  const logRowHeight =
    Math.round(token.lineHeight * token.fontSize) +
    (token.Listy?.itemPaddingBlock ?? token.paddingSM) * 2;
  const panelRef = useRef<HTMLDivElement>(null);
  const [widePanel, setWidePanel] = useState(false);
  const inlineActions = widePanel && variant === "docked";
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const measure = () => {
      const wide = panel.clientWidth >= 760;
      setWidePanel(wide);
      // 页签和边框共 40px；窄面板的日志工具栏独占 36px。
      const twoFramesHeight = 40 + (wide ? 0 : 36) + 2 * logRowHeight;
      onMinHeightChange?.(Math.max(DEFAULT_BOTTOM_PANEL_HEIGHT, twoFramesHeight));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [logRowHeight, onMinHeightChange]);
  const messages = useAppStore((s) => s.messages);
  const commLog = useAppStore((s) => s.commLog);
  const clearCommLog = useAppStore((s) => s.clearCommLog);
  const notes = useAppStore((s) => s.workspace.notes);
  const setNotes = useAppStore((s) => s.setNotes);
  const host = useAppStore((s) => s.host);
  const setPanelLayout = useAppStore((s) => s.setPanelLayout);
  const panelLayout = useAppStore((s) => s.workspace.panelLayout);
  const properties = host?.getCommProperties() ?? null;
  const propertiesRef = useRef<HTMLParagraphElement>(null);
  const connectionState = useAppStore((s) => s.connectionState);
  // 插件面板贡献：有贡献时显示「插件」页签。
  const pluginPanels = usePluginContributions<PanelContribution[]>(host, "panels");

  // drawer 形态下抽屉自身控制高度，忽略持久化的折叠态（否则抽屉内会出现“只剩标签栏”的空白）。
  const collapsed = variant === "drawer" ? false : panelLayout.bottomPanelCollapsed;
  // 可用页签集合：`plugins` 仅在有插件面板贡献时存在。
  const tabKeys = [
    "messages",
    "commlog",
    "properties",
    "notes",
    ...(pluginPanels.length > 0 ? ["plugins"] : []),
  ];
  // 失效指向兜底：持久化的 activeBottomTab 可能指向已不存在的页签（典型：插件
  // 卸载后残留 `plugins`）→ 回退 Messages，避免空内容区；并把纠正写回持久化，不残留无效值。
  const activeTab = tabKeys.includes(panelLayout.activeBottomTab)
    ? panelLayout.activeBottomTab
    : "messages";
  useEffect(() => {
    if (activeTab !== panelLayout.activeBottomTab) {
      setPanelLayout({ activeBottomTab: activeTab });
    }
  }, [activeTab, panelLayout.activeBottomTab, setPanelLayout]);
  // 折叠时新错误到达 → Messages 标签红点（事件驱动，避免在 effect 中 setState）。
  const [seenCount, setSeenCount] = useState(0);
  const lastErrorIndex = useMemo(() => {
    let index = -1;
    messages.forEach((message, i) => {
      if (message.level === "error") index = i;
    });
    return index;
  }, [messages]);
  const unseenError = lastErrorIndex >= seenCount && (collapsed || activeTab !== "messages");

  const markSeen = (): void => setSeenCount(messages.length);

  const toggleCollapsed = (): void => {
    if (collapsed) markSeen();
    setPanelLayout({ bottomPanelCollapsed: !collapsed });
  };

  const handleTabChange = (key: string): void => {
    // 折叠状态点击标签：展开并切换（折叠时内容不可见）。
    if (key === "messages") markSeen();
    setPanelLayout({ activeBottomTab: key, bottomPanelCollapsed: false });
  };

  const levelColor = (level: string): string =>
    level === "error" ? "red" : level === "warning" ? "orange" : "blue";
  const levelIcon = (level: string): React.ReactNode =>
    level === "error" ? (
      <CloseCircleOutlined />
    ) : level === "warning" ? (
      <WarningOutlined />
    ) : (
      <InfoCircleOutlined />
    );

  // 通信日志：自动滚动开关（会话级，不持久化）+ 跟随状态。

  return {
    panelRef,
    collapsed,
    variant,
    activeTab,
    handleTabChange,
    inlineActions,
    t,
    toggleCollapsed,
    unseenError,
    pluginPanels,
    host,
    commLog,
    i18n,
    notes,
    propertiesRef,
    messages,
    properties,
    message,
    modal,
    levelColor,
    levelIcon,
    setSeenCount,
    setNotes,
    clearCommLog,
    logRowHeight,
    connectionState,
  };
}
