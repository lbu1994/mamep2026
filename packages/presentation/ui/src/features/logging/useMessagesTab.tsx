import Tag from "antd/es/tag";
import type { usePanelLayout } from "./usePanelLayout";
import type { usePanelExport } from "./usePanelExport";

export function useMessagesTab(
  panelLayoutModel: ReturnType<typeof usePanelLayout>,
  panelExportModel: ReturnType<typeof usePanelExport>,
) {
  const { messages, t, levelColor, levelIcon, i18n } = panelLayoutModel;
  const { messageText } = panelExportModel;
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
            <span className="log-row__text">{messageText(message)}</span>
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
