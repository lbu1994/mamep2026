import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Trans, useTranslation } from "react-i18next";
import { App as AntApp } from "antd";
import Badge from "antd/es/badge";
import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import Input from "antd/es/input";
import Listy from "antd/es/listy";
import type { ListyRef } from "antd/es/listy";
import Switch from "antd/es/switch";
import Tabs from "antd/es/tabs";
import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import { theme } from "antd";
import {
  MessageOutlined,
  SwapOutlined,
  ControlOutlined,
  FormOutlined,
  AppstoreOutlined,
  ClearOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  DownOutlined,
  DownloadOutlined,
  InfoCircleOutlined,
  MoreOutlined,
  UpOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import type { FlowControl } from "@mamep2026/domain";
import { DEFAULT_BOTTOM_PANEL_HEIGHT } from "@mamep2026/domain";
import type { ApplicationMessage, CommunicationLogEntry } from "@mamep2026/logging";
import {
  communicationLogExportFileName,
  serializeCommunicationLogToCsv,
} from "@mamep2026/logging";
import { useAppStore } from "../../state/app-store";
import { hasPlatformCapability } from "../../host/host-contracts";
import { isNearBottom } from "./log-scroll";
import { usePluginContributions } from "../plugin/use-contributions";
import { PluginPanels, type PanelContribution } from "../plugin/plugin-contributions";

const frameTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
});

/**
 * 通信日志单行（性能优化）：memo 后追加新日志时，旧行 entry 引用不变即跳过整棵子树重渲染，
 * 避免高频轮询日志把 O(n) 列表重渲染（含 toLocaleTimeString 与 antd Tag 开销）摊到每次 append。
 */
const CommLogRow = memo(function CommLogRow({
  entry,
}: {
  entry: CommunicationLogEntry;
}) {
  const { t } = useTranslation();
  return (
    <div className="log-row comm-frame" data-direction={entry.direction}>
      <span className="log-row__time">{frameTime.format(entry.timestamp)}</span>
      <Tag
        title={
          entry.direction === "request"
            ? t("panel.request")
            : t("panel.response")
        }
        color={entry.direction === "request" ? "blue" : "green"}
        icon={
          <span aria-hidden="true">
            {entry.direction === "request" ? "↑" : "↓"}
          </span>
        }
      >
        {entry.direction === "request" ? "TX" : "RX"}
      </Tag>
      <span className="log-row__text">
        <Typography.Text code>{entry.bytesHex}</Typography.Text>
      </span>
    </div>
  );
});
CommLogRow.displayName = "CommLogRow";

export interface BottomPanelProps {
  /**
   * 形态：
   * - `docked`（默认）：桌面常驻面板，可拖拽调高、可折叠；
   * - `drawer`：移动端底部抽屉内，高度由抽屉控制，**不套用折叠态也不渲染折叠按钮**。
   */
  variant?: "docked" | "drawer";
  onMinHeightChange?: (height: number) => void;
}

export function BottomPanel({
  variant = "docked",
  onMinHeightChange,
}: BottomPanelProps = {}): React.ReactNode {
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
  const pluginPanels = usePluginContributions<PanelContribution[]>(
    host,
    "panels",
  );

  // drawer 形态下抽屉自身控制高度，忽略持久化的折叠态（否则抽屉内会出现“只剩标签栏”的空白）。
  const collapsed =
    variant === "drawer" ? false : panelLayout.bottomPanelCollapsed;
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
  const unseenError =
    lastErrorIndex >= seenCount && (collapsed || activeTab !== "messages");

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
  const [autoScroll, setAutoScroll] = useState(true);
  const stickToBottom = useRef(true);
  const listyRef = useRef<ListyRef | null>(null);
  // Listy 的 height 是数字 prop，必须跟随面板内容区实际高度（面板高度可拖拽调节）。
  const [commLogArea, setCommLogArea] = useState<HTMLDivElement | null>(null);
  // 非零默认避免首次渲染退化为全量渲染；后续由渲染驱动测量修正。
  const [commListHeight, setCommListHeight] = useState(120);

  useLayoutEffect(() => {
    const area = commLogArea;
    if (!area || collapsed || activeTab !== "commlog") return;
    const measure = () => setCommListHeight(area.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [commLogArea, activeTab, collapsed]);

  // Align before the browser delivers scroll events for the previous update.
  // Deferring to rAF lets those events compare an old offset with the new height
  // and pause following. Depend on the entries even when retention keeps the count fixed.
  useLayoutEffect(() => {
    if (
      !autoScroll ||
      !stickToBottom.current ||
      collapsed ||
      activeTab !== "commlog"
    )
      return;
    const lastSeq = commLog[commLog.length - 1]?.seq;
    if (lastSeq === undefined) return;
    listyRef.current?.scrollTo({ key: lastSeq, align: "bottom" });
  }, [commLog, autoScroll, activeTab, collapsed, commListHeight]);

  const handleCommScroll = (e: React.UIEvent<HTMLElement>): void => {
    const el = e.currentTarget;
    stickToBottom.current = isNearBottom(
      el.scrollHeight,
      el.scrollTop,
      el.clientHeight,
    );
  };

  const messageText = (entry: ApplicationMessage): string =>
    i18n.exists(entry.messageKey)
      ? t(entry.messageKey, {
          address: entry.detail ?? "",
          detail: entry.detail ?? "",
          ...entry.params,
        })
      : entry.messageKey;

  const panelText = (): string => {
    switch (activeTab) {
      case "notes":
        return notes;
      case "properties":
        return (
          propertiesRef.current?.innerText ??
          propertiesRef.current?.textContent ??
          ""
        );
      case "messages":
        return messages
          .map((entry) => {
            const detail =
              entry.detail && !i18n.exists(entry.messageKey)
                ? " " + entry.detail
                : "";
            return `[${new Date(entry.timestamp).toLocaleTimeString()}] ${entry.level.toUpperCase()}  ${messageText(entry)}${detail}`;
          })
          .join("\n");
      case "commlog":
        return commLog
          .map((entry) => {
            const direction = t(
              entry.direction === "request"
                ? "panel.request"
                : "panel.response",
            );
            return `[${new Date(entry.timestamp).toLocaleTimeString()}] ${direction}  ${entry.bytesHex}`;
          })
          .join("\n");
      default:
        return "";
    }
  };
  const hasContent =
    activeTab === "commlog"
      ? commLog.length > 0
      : activeTab === "messages"
        ? messages.length > 0
        : activeTab === "properties"
          ? properties !== null
          : notes.length > 0;

  const handleCopy = async (): Promise<void> => {
    if (!host || !hasContent) return;
    if (!hasPlatformCapability(host.capabilities, "clipboard")) {
      message.error(t("errors.clipboardUnavailable"));
      return;
    }
    const text = panelText();
    const result = await host.copyTextToClipboard(text);
    if (result.ok) {
      message.success(t("panel.copySuccess"));
    } else {
      message.error(t("errors.clipboardUnavailable"));
    }
  };

  // 通信日志 CSV 导出（PRD §8.3 P1）：仅导出当前缓冲区，不提供搜索/过滤。
  // 导出前按 PRD §15.3.6 / TECH_DESIGN §20.6 提示可能包含设备地址与通信数据。
  // 序列化在 packages/application/logging（纯函数）；平台落盘/下载经 AppHost.saveTextFile 端口。
  const handleExport = async (): Promise<void> => {
    if (!host || !hasContent) return;
    if (activeTab !== "commlog") {
      const result = await host.saveTextFile({
        suggestedName: `${activeTab}.txt`,
        content: panelText(),
        mimeType: "text/plain",
      });
      if (!result.ok) message.error(t("panel.exportFailed"));
      else if (result.value.saved) message.success(t("panel.exportSuccess"));
      return;
    }
    await modal.confirm({
      title: t("panel.exportConfirmTitle"),
      content: t("panel.exportConfirmContent"),
      okText: t("panel.export"),
      cancelText: t("connection.cancel"),
      onOk: async () => {
        const csv = serializeCommunicationLogToCsv(commLog);
        const suggestedName = communicationLogExportFileName(commLog);
        const result = await host.saveTextFile({
          suggestedName,
          content: csv,
          mimeType: "text/csv",
        });
        if (!result.ok) {
          message.error(t("panel.exportFailed"));
          return;
        }
        if (result.value.saved) {
          message.success(t("panel.exportSuccess"));
        } else {
          // 用户在保存对话框中取消：非错误，静默提示已取消。
          message.info(t("panel.exportCancelled"));
        }
      },
    });
  };

  const messagesTab = (
    <div className="log-list message-list">
      {messages.length === 0 ? (
        <div className="bottom-panel__empty">{t("panel.noMessages")}</div>
      ) : (
        messages.map((message, index) => (
          <div
            key={index}
            className={
              "log-row" +
              (message.level === "error"
                ? " log-row--error"
                : message.level === "warning"
                  ? " log-row--warning"
                  : "")
            }
          >
            <span className="log-row__time">
              {new Date(message.timestamp).toLocaleTimeString()}
            </span>
            <Tag
              className="log-row__level"
              color={levelColor(message.level)}
              icon={levelIcon(message.level)}
            >
              {message.level}
            </Tag>
            <span className="log-row__text">
              {messageText(message)}
            </span>
            {message.detail !== null && !i18n.exists(message.messageKey) ? (
              <span className="log-row__detail">{message.detail}</span>
            ) : null}
          </div>
        ))
      )}
    </div>
  );

  const tabActions = (
    <div className="comm-log__toolbar">
      {activeTab === "commlog" && (
        <label className="comm-log__autoscroll">
          <Switch
            size="small"
            checked={autoScroll}
            onChange={(checked) => {
              stickToBottom.current = checked;
              setAutoScroll(checked);
            }}
            aria-label={t("panel.autoScroll")}
          />
          {t("panel.autoScroll")}
        </label>
      )}
      {activeTab !== "properties" && (
        <Button
          size="small"
          type="text"
          icon={<ClearOutlined />}
          onClick={() => {
            if (activeTab === "messages") {
              setSeenCount(0);
              useAppStore.getState().clearMessages();
            } else if (activeTab === "notes") setNotes("");
            else clearCommLog();
          }}
        >
          {t("panel.clear")}
        </Button>
      )}
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [
            {
              key: "copy",
              label: t("panel.copy"),
              icon: <CopyOutlined />,
              disabled: !hasContent || host === null,
              onClick: () => void handleCopy(),
            },
            {
              key: "export",
              label: t("panel.export"),
              icon: <DownloadOutlined />,
              disabled: !hasContent || host === null,
              onClick: () => void handleExport(),
            },
          ],
        }}
      >
        <Button
          size="small"
          type="text"
          icon={<MoreOutlined />}
          aria-label={t("table.moreActions")}
        />
      </Dropdown>
    </div>
  );

  const commLogTab = (
    <div
      className="comm-log"
      style={
        {
          "--mamep-log-row-height": `${logRowHeight}px`,
        } as React.CSSProperties
      }
    >
      {!inlineActions && activeTab === "commlog" && tabActions}
      <div ref={setCommLogArea} className="comm-log__area">
        {commLog.length === 0 ? (
          <div className="bottom-panel__empty">{t("panel.noFrames")}</div>
        ) : (
          <Listy<CommunicationLogEntry>
            ref={listyRef}
            virtual
            items={commLog}
            rowKey="seq"
            height={commListHeight}
            onScroll={handleCommScroll}
            classNames={{ root: "comm-log__list log-list" }}
            // antd Listy 的 item 默认带 itemPaddingBlock 纵向 padding，会叠加在 .log-row 高度上
            // 造成实际行高 > itemHeight；覆盖为 0，使行高由 .log-row 决定（= logRowHeight ≈ itemHeight）。
            styles={{ item: { padding: 0, border: 0 } }}
            itemRender={(entry) => <CommLogRow entry={entry} />}
          />
        )}
      </div>
    </div>
  );

  const flowControlLabels: Record<FlowControl, string> = {
    off: t("panel.noFlow"),
    "rts-cts": t("panel.flowMode", { mode: t("connection.flowRtsCts") }),
    "xon-xoff": t("panel.flowMode", { mode: t("connection.flowXonXoff") }),
  };

  const parityLabels = new Map([
    ["none", t("panel.noParity")],
    ["even", t("panel.evenParity")],
    ["odd", t("panel.oddParity")],
  ]);

  const separator = <span className="comm-props__separator">/</span>;
  const propertiesTab = properties ? (
    <p ref={propertiesRef} className="comm-props">
      <strong className={/[a-z]{2,}/.test(properties.portLabel ?? "") ? "comm-props__mixed-case-device" : undefined}>
        {properties.portLabel || "—"}
      </strong>{" "}{separator}{" "}
      <span className="comm-props__status" data-conn-state={connectionState}>
        {t(`state.${connectionState}`)}
      </span>
      {" "}{separator}{" "}
      <Trans
        i18nKey={properties.protocol === "tcp" ? "panel.tcpSummary" : "panel.rtuSummary"}
        values={{
          baud: properties.baudRate,
          bits: properties.dataBits,
          stop: properties.stopBits,
          stopUnit: t("panel.stopBits", { count: properties.stopBits }),
          unit: properties.unitId ?? "—",
          timeout: properties.timeoutMs,
          retry: properties.retryCount,
        }}
        components={{
          sep: separator,
          value: <strong />,
          parity: <span>{parityLabels.get(properties.parity) ?? properties.parity}</span>,
          flow: <span>{flowControlLabels[properties.flowControl]}</span>,
        }}
      />
    </p>
  ) : (
    <div className="bottom-panel__empty">{t("panel.noProperties")}</div>
  );

  const notesTab = (
    <Input.TextArea
      className="bottom-panel__notes"
      aria-label={t("panel.notes")}
      placeholder={t("panel.notesPlaceholder")}
      value={notes}
      onChange={(e) => setNotes(e.target.value)}
    />
  );

  const withActions = (key: string, content: React.ReactNode) => (
    <div className="bottom-panel__tab-content">
      {!inlineActions && activeTab === key && tabActions}
      {content}
    </div>
  );

  return (
    <div
      ref={panelRef}
      className={
        collapsed
          ? "bottom-panel bottom-panel--collapsed"
          : variant === "drawer"
            ? "bottom-panel bottom-panel--drawer"
            : "bottom-panel"
      }
    >
      <Tabs
        size="small"
        activeKey={activeTab}
        onChange={handleTabChange}
        tabBarGutter={2}
        onTabClick={(key) => {
          if (collapsed && key === activeTab) handleTabChange(key);
        }}
        tabBarExtraContent={
          variant === "docked" && (
            <div className="bottom-panel__actions">
              {!collapsed &&
                inlineActions &&
                activeTab !== "plugins" &&
                tabActions}
              <Button
                type="text"
                size="small"
                aria-expanded={!collapsed}
                aria-label={collapsed ? t("panel.expand") : t("panel.collapse")}
                icon={collapsed ? <UpOutlined /> : <DownOutlined />}
                onClick={toggleCollapsed}
              />
            </div>
          )
        }
        items={[
          {
            key: "messages",
            icon: <MessageOutlined aria-hidden />,
            label: (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                {t("panel.messages")}
                <Badge dot={unseenError} />
              </span>
            ),
            children: withActions("messages", messagesTab),
          },
          {
            key: "commlog",
            icon: <SwapOutlined aria-hidden />,
            label: t("panel.commLog"),
            children: commLogTab,
          },
          {
            key: "properties",
            icon: <ControlOutlined aria-hidden />,
            label: t("panel.properties"),
            children: withActions("properties", propertiesTab),
          },
          { key: "notes", icon: <FormOutlined aria-hidden />, label: t("panel.notes"), children: withActions("notes", notesTab) },
          ...(pluginPanels.length > 0
            ? [
                {
                  key: "plugins",
                  icon: <AppstoreOutlined aria-hidden />,
                  label: t("panel.plugins"),
                  children: (
                    <PluginPanels
                      host={host}
                      active={!collapsed && activeTab === "plugins"}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
