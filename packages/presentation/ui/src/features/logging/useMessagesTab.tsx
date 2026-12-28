import { useLayoutEffect, useRef } from "react";
import { MessageContent, MessageMark } from "./MessageContent";
import type { usePanelLayout } from "./usePanelLayout";
import type { usePanelExport } from "./usePanelExport";

export function useMessagesTab(
  panelLayoutModel: ReturnType<typeof usePanelLayout>,
  panelExportModel: ReturnType<typeof usePanelExport>,
) {
  const { messages, t, i18n } = panelLayoutModel;
  const { messageSubject, messageText } = panelExportModel;
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastFollowedTop = useRef(-1);
  function followLatest(node: HTMLDivElement) {
    if (!following.current) return;
    node.scrollTop = node.scrollHeight;
    lastFollowedTop.current = node.scrollTop;
  }
  const visible = !panelLayoutModel.collapsed && panelLayoutModel.activeTab === "messages";
  useLayoutEffect(() => {
    const node = list.current;
    if (!node || !visible || typeof ResizeObserver === "undefined") return;
    // 面板拖动或正文折行时，仅为原本跟随最新消息的用户保持底部可见。
    const observer = new ResizeObserver(() => followLatest(node));
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);
  useLayoutEffect(() => {
    if (!messages.length) following.current = true;
    const node = list.current;
    if (visible && node) followLatest(node);
  }, [messages, visible]);
  const messagesTab = (
    <div
      ref={list}
      className="log-list message-list"
      onScroll={({ currentTarget: node }) => {
        // 连续缩小面板时，上一次自动定位的 scroll 事件可能在下一次布局后到达。
        if (following.current && node.scrollTop === lastFollowedTop.current) return;
        if (node.clientHeight > 0) {
          following.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 2;
        }
      }}
    >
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
            <MessageMark level={message.level} />
            <span className="log-row__text">
              <MessageContent subject={messageSubject(message)} text={messageText(message)} />
            </span>
            {message.detail !== null && !i18n.exists(message.messageKey) ? (
              <span className="log-row__detail">{message.detail}</span>
            ) : null}
          </div>
        ))
      )}
    </div>
  );

  return { messagesTab };
}
