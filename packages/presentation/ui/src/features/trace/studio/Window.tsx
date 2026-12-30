import { useEffect, useRef, useState, type ReactNode } from "react";
import { CloseOutlined, ExpandOutlined, ShrinkOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { focusWindow, editProfile } from "./registry";
import type { Capture } from "./capture";

export function Grip({
  change,
  value,
  vertical = false,
}: {
  change: (n: number) => void;
  value: number;
  vertical?: boolean;
}) {
  const { t } = useTranslation();
  function move(next: number) {
    change(Math.max(15, Math.min(85, next)));
  }
  return (
    <div
      className={vertical ? "ts-grip vertical" : "ts-grip"}
      role="separator"
      aria-label={t("trace.resize")}
      aria-valuenow={Math.round(value)}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key.startsWith("Arrow")) {
          e.stopPropagation();
          e.preventDefault();
        }
        if (["ArrowDown", "ArrowRight"].includes(e.key)) move(value + 2);
        if (["ArrowUp", "ArrowLeft"].includes(e.key)) move(value - 2);
      }}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const rect = e.currentTarget.parentElement?.getBoundingClientRect();
        if (rect)
          move(100 * (vertical ? (e.clientX - rect.x) / rect.width : (e.clientY - rect.y) / rect.height));
      }}
    />
  );
}
// 原生选择器先处理 Esc，避免同一次按键还关闭采样设置。
function keepPickerEscapeLocal(event: React.KeyboardEvent) {
  if (
    event.key === "Escape" &&
    event.target instanceof Element &&
    CSS.supports?.("selector(select:open)") &&
    event.target.closest("select:open")
  ) {
    event.stopPropagation();
  }
}

interface Props {
  capture: Capture;
  layer: number;
  number: number;
  keyboard: (event: React.KeyboardEvent) => void;
  close: () => void;
  children: ReactNode;
  compact: (value: boolean) => void;
}
export function Window({ capture, layer, number, keyboard, close, children, compact }: Props) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [initial] = useState(() => capture.profile?.box);
  const [max, setMax] = useState(initial?.max ?? false);
  const [pos, position] = useState(() => ({
    x: initial?.x ?? Math.max(0, (window.innerWidth - 1040) / 2 + layer * 22),
    y: initial?.y ?? Math.max(0, (window.innerHeight - 680) / 2 + layer * 22),
  }));
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    function adjust() {
      if (!el) return;
      const rect = el.getBoundingClientRect();
      compact(rect.width < 680);
      if (!max)
        position((p) => {
          const x = Math.max(0, Math.min(p.x, window.innerWidth - rect.width));
          const y = Math.max(0, Math.min(p.y, window.innerHeight - rect.height));
          return p.x === x && p.y === y ? p : { x, y };
        });
    }
    const observer = new ResizeObserver(adjust);
    observer.observe(el);
    window.addEventListener("resize", adjust);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", adjust);
    };
  }, [max, compact]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function store() {
      if (!el) return;
      const old = capture.profile?.box;
      const box = {
        ...pos,
        width: max ? (old?.width ?? 1040) : el.offsetWidth,
        height: max ? (old?.height ?? 680) : el.offsetHeight,
        max,
      };
      if (JSON.stringify(old) !== JSON.stringify(box)) editProfile(capture.id, { box });
    }
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(store, 120);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    schedule();
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [pos, max, capture]);
  const title = capture.profile?.name ?? "Trace " + number;
  return (
    <div
      ref={ref}
      id={"window-" + capture.id}
      className="ts-window"
      role="dialog"
      tabIndex={-1}
      aria-label={title}
      data-max={max}
      style={{
        left: max ? 0 : pos.x,
        top: max ? 0 : pos.y,
        width: initial?.width,
        height: initial?.height,
        zIndex: 810 + layer,
      }}
      onKeyDownCapture={keepPickerEscapeLocal}
      onPointerDownCapture={() => focusWindow(capture.id)}
      onFocusCapture={() => focusWindow(capture.id)}
      onKeyDown={(e) => {
        keyboard(e);
        if (e.key !== "Escape") e.stopPropagation();
        else if (!e.isPropagationStopped() && max) {
          setMax(false);
          e.stopPropagation();
        }
      }}
    >
      <header
        className="ts-title"
        onDoubleClick={(e) => {
          if (!(e.target instanceof Element && e.target.closest("button"))) setMax(!max);
        }}
        onPointerDown={(e) => {
          if (max || e.button !== 0 || (e.target instanceof Element && e.target.closest("button"))) return;
          drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          position({
            x: Math.max(0, Math.min(window.innerWidth - e.currentTarget.offsetWidth - 2, e.clientX - d.x)),
            y: Math.max(0, Math.min(window.innerHeight - 48, e.clientY - d.y)),
          });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <span className="ts-mark" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path
              d="M2 13h4l3-9 5 16 3-10 2 3h3"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <strong>{title}</strong>
        <span className="ts-sheet">
          {capture.archive?.refs[0]?.name ??
            capture.sheet?.name ??
            (capture.archive ? "CSV" : t("trace.missing"))}
        </span>
        <span className="ts-state" data-active={capture.active}>
          <b />
          {t("trace." + (capture.archive ? "historical" : capture.status))}
        </span>
        {!capture.archive && capture.history.isFrozen && (
          <span className="ts-frozen">{t("trace.frozen")}</span>
        )}
        <button
          aria-label={t(max ? "trace.restore" : "trace.maximize")}
          title={t(max ? "trace.restore" : "trace.maximize")}
          onClick={() => setMax(!max)}
        >
          {max ? <ShrinkOutlined /> : <ExpandOutlined />}
        </button>
        <button aria-label={t("trace.close")} title={t("trace.close")} onClick={close}>
          <CloseOutlined />
        </button>
      </header>
      {children}
    </div>
  );
}
