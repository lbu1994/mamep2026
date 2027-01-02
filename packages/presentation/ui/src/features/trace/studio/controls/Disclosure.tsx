import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useOverlayClose } from "../../../../shared/overlay/overlay-close";

interface Props {
  kind: "more" | "analysis" | "info" | "presets";
  disabled?: boolean;
  label: string;
  trigger: ReactNode;
  children: ReactNode;
}

// 同一组控件随容器宽度在栏内和弹层间切换，保留输入、弹窗和正在运行的任务。
export function Disclosure({ kind, label, trigger, children, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  function dismiss() {
    setOpen(false);
    toggle.current?.focus();
  }
  useOverlayClose(open, dismiss);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      const target = event.target;
      if (target instanceof Element && !root.current?.contains(target) && !target.closest(".ant-dropdown")) {
        setOpen(false);
      }
    }
    const observer = new ResizeObserver(() => {
      if (!toggle.current?.offsetWidth) setOpen(false);
    });
    if (toggle.current) observer.observe(toggle.current);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return (
    <div
      ref={root}
      className={"ts-fold ts-fold-" + kind}
      data-open={open}
      onKeyDown={(e) => {
        if (open && e.key === "Escape" && e.target instanceof Element && root.current?.contains(e.target)) {
          e.stopPropagation();
          dismiss();
        }
      }}
    >
      <button
        ref={toggle}
        className="ts-toggle"
        aria-label={label}
        disabled={disabled}
        title={label}
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      <div
        id={id}
        className="ts-items"
        onClick={(event) => {
          if (!open || !(event.target instanceof Element)) return;
          const control = event.target.closest("button,[role=menuitem]");
          if (control && !control.matches(".ts-file")) dismiss();
        }}
      >
        {(open || kind !== "presets") && children}
      </div>
    </div>
  );
}
