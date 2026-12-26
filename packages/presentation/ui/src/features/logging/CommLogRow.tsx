import { memo } from "react";
import { useTranslation } from "react-i18next";
import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import type { CommunicationLogEntry } from "@mamep2026/logging";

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
export const CommLogRow = memo(function CommLogRow({ entry }: { entry: CommunicationLogEntry }) {
  const { t } = useTranslation();
  return (
    <div className="log-row comm-frame" data-direction={entry.direction}>
      <span className="log-row__time">{frameTime.format(entry.timestamp)}</span>
      <Tag
        title={entry.direction === "request" ? t("panel.request") : t("panel.response")}
        color={entry.direction === "request" ? "blue" : "green"}
        icon={<span aria-hidden="true">{entry.direction === "request" ? "↑" : "↓"}</span>}
      >
        {entry.direction === "request" ? "TX" : "RX"}
      </Tag>
      <span className="log-row__text">
        {entry.traceName && <b>[{entry.traceName}] </b>}
        {entry.traceName && entry.errorCode && <span>{entry.errorCode} </span>}
        <Typography.Text code>{entry.bytesHex}</Typography.Text>
      </span>
    </div>
  );
});

CommLogRow.displayName = "CommLogRow";
