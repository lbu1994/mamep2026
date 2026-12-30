import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../state/app-store";

/** 独立订阅红点，日志追加不触发工作台或表格重绘。保留按钮节点供抽屉归还焦点。 */
export function PanelLauncher({ ref, visible, onOpen }: {
  ref?: Ref<HTMLButtonElement>;
  visible: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const unread = useAppStore((s) => s.unreadPanelError !== null);
  const label = t("panel.expand");
  const description = unread ? t("panel.unreadError") : undefined;
  return (
    <button
      ref={ref}
      type="button"
      hidden={!visible}
      className="panel-launcher"
      aria-label={label}
      aria-description={description}
      title={description ? `${label} · ${description}` : label}
      onClick={onOpen}
    >
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2.5" y="3.5" width="19" height="17" rx="3" />
        <path d="M3 15.5h18M8.5 11.5 12 8l3.5 3.5" />
      </svg>
      {unread && <span className="panel-launcher__dot" aria-hidden="true" />}
    </button>
  );
}
