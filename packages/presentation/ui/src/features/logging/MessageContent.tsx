import { CheckCircleOutlined, CloseCircleOutlined, InfoCircleOutlined, WarningOutlined } from "@ant-design/icons";
import type { MessageLevel } from "@mamep2026/logging";

const icons = {
  info: InfoCircleOutlined,
  success: CheckCircleOutlined,
  warning: WarningOutlined,
  error: CloseCircleOutlined,
};

export function MessageMark({ level, compact = false }: { level: MessageLevel; compact?: boolean }) {
  const Icon = icons[level];
  return (
    <span className={compact ? "message-mark" : "message-mark log-row__level"} data-level={level}>
      <Icon aria-hidden />
      {compact ? null : <span>{level}</span>}
    </span>
  );
}

export function MessageContent({ subject, text }: { subject: string; text: string }) {
  return (
    <span className="message-content">
      {subject && <strong className="message-content__subject">{subject}</strong>}
      <span className="message-content__body">{text}</span>
    </span>
  );
}
