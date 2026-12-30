import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { App as AntApp } from "antd";
import { theme } from "antd";
import { DEFAULT_BOTTOM_PANEL_HEIGHT } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { usePluginContributions } from "../plugin/use-contributions";
import { type PanelContribution } from "../plugin/plugin-contributions";
import type { BottomPanelProps } from "./BottomPanel";

export function usePanelLayout(props: BottomPanelProps) {
  const { variant = "docked", onMinHeightChange } = props;
  const collapsed = props.visible === false;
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
    if (!panel || collapsed) return;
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
  }, [logRowHeight, onMinHeightChange, collapsed]);
  // 隐藏时停止订阅高频数据，日志仍由 store 接收。重新展开时直接取最新列表。
  const messages = useAppStore((s) => collapsed ? useAppStore.getInitialState().messages : s.messages);
  const commLog = useAppStore((s) => collapsed ? useAppStore.getInitialState().commLog : s.commLog);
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
  const unread = useAppStore((s) => s.unreadPanelError !== null);
  const unseenError = unread && (collapsed || activeTab !== "messages");
  useLayoutEffect(() => {
    if (unread && !unseenError) useAppStore.getState().markPanelErrorsRead();
  }, [unread, unseenError]);
  const { focusTabRef } = props;
  useLayoutEffect(() => {
    if (collapsed || !focusTabRef?.current) return;
    focusTabRef.current = false;
    panelRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }, [focusTabRef, collapsed]);

  const handleTabChange = (key: string): void => {
    setPanelLayout({ activeBottomTab: key });
  };

  return {
    panelRef,
    collapsed,
    variant,
    activeTab,
    handleTabChange,
    inlineActions,
    t,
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
    setNotes,
    clearCommLog,
    logRowHeight,
    connectionState,
  };
}
