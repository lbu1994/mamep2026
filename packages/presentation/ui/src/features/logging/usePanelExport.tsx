import type { ApplicationMessage } from "@mamep2026/logging";
import { communicationLogExportFileName, serializeCommunicationLogToCsv } from "@mamep2026/logging";
import { hasPlatformCapability } from "../../host/host-contracts";
import type { usePanelLayout } from "./usePanelLayout";

function messageSubject(entry: ApplicationMessage) {
  const subject = entry.params?.subject;
  return typeof subject === "string" ? subject : "";
}

export function usePanelExport(panelLayoutModel: ReturnType<typeof usePanelLayout>) {
  const {
    i18n,
    t,
    activeTab,
    notes,
    propertiesRef,
    messages,
    commLog,
    properties,
    host,
    message,
    modal,
  } = panelLayoutModel;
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
        return propertiesRef.current?.innerText ?? propertiesRef.current?.textContent ?? "";
      case "messages":
        return messages
          .map((entry) => {
            const detail = entry.detail && !i18n.exists(entry.messageKey) ? " " + entry.detail : "";
            const body = [messageSubject(entry), messageText(entry)].filter(Boolean).join(" · ");
            return `[${new Date(entry.timestamp).toLocaleTimeString()}] ${entry.level.toUpperCase()}  ${body}${detail}`;
          })
          .join("\n");
      case "commlog":
        return commLog
          .map((entry) => {
            const direction = t(entry.direction === "request" ? "panel.request" : "panel.response");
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

  return { messageSubject, messageText, hasContent, handleCopy, handleExport };
}
