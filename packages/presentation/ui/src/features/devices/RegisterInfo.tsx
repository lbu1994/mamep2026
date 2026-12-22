import { InfoCircleOutlined } from "@ant-design/icons";
import { lazy, Suspense, useState, useEffect, useRef } from "react";
import type { RegisterRow } from "@mamep2026/domain";
import { useDevices } from "./state";
import { useAppStore } from "../../state/app-store";
const Detail = lazy(() => import("./RegisterDetail"));
export function RegisterInfo({ row }: { row: RegisterRow }) {
  const requested = useDevices((s) => s.detail === row.rowId);
  const [active, show] = useState(false);
  const zh = useAppStore((s) => s.workspace.preferences.language === "zh-CN");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const title = zh ? "寄存器详情" : "Register details";
  const button = (
    <button
      className="device-info"
      aria-label={title}
      aria-expanded={requested || active}
      onMouseEnter={() => {
        clearTimeout(timer.current);
        show(true);
      }}
      onFocus={() => show(true)}
      onClick={(e) => {
        e.stopPropagation();
        show(true);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      {row.definition?.overrides?.length ? (
        <strong> *</strong>
      ) : (
        <InfoCircleOutlined aria-hidden />
      )}
    </button>
  );
  function close() {
    show(false);
    if (requested) useDevices.setState({ detail: undefined });
  }
  return (
    <span
      className="device-info-wrap"
      onMouseLeave={(e) => {
        if (!requested && !e.currentTarget.contains(document.activeElement))
          timer.current = setTimeout(() => {
            if (!document.querySelector(".device-detail:hover")) show(false);
          }, 260);
      }}
    >
      {button}
      {(active || requested) && (
        <Suspense>
          <Detail row={row} close={close} />
        </Suspense>
      )}
    </span>
  );
}
