import { useAppStore } from "../../state/app-store";
import Splitter from "antd/es/splitter";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
const initial = 360;
const minWidth = 280;
export function DeviceSplit({
  children,
  browser,
}: {
  children: ReactNode;
  browser: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(initial);
  const [available, setAvailable] = useState(0);
  const enabled = !!browser;
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !enabled) return;
    const update = () => setAvailable(root.clientWidth);
    const watcher = new ResizeObserver(update);
    watcher.observe(root);
    update();
    return () => watcher.disconnect();
  }, [enabled]);
  const overlay = available < 760;
  const max = Math.min(700, Math.floor(available * 0.55));
  const clamp = (w: number) => Math.min(max, Math.max(minWidth, w));
  const size = clamp(width);
  const open = !!browser && !overlay;
  return (
    <div className="device-split" ref={ref}>
      <Splitter
        orientation="horizontal"
        classNames={{ dragger: "device-divider" }}
        draggerIcon={
          <span
            className="device-grip"
            role="separator"
            aria-orientation="vertical"
            aria-label={useWidthLabel()}
            tabIndex={0}
            aria-valuenow={size}
            aria-valuemin={minWidth}
            aria-valuemax={max}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                e.stopPropagation();
                resize(clamp(size + (e.key === "ArrowLeft" ? 16 : -16)));
              }
            }}
            onDoubleClick={() => resize(initial)}
          />
        }
        onResize={(sizes) => {
          const w = sizes[1];
          if (w !== undefined) resize(clamp(Math.round(w)));
        }}
      >
        <Splitter.Panel key="main" className="device-main">
          {children}
        </Splitter.Panel>
        {open && (
          <Splitter.Panel key="browser" size={size} min={minWidth} max={max}>
            {browser}
          </Splitter.Panel>
        )}
      </Splitter>
      {overlay && browser}
    </div>
  );
}
function useWidthLabel() {
  return useAppStore((s) =>
    s.workspace.preferences.language === "zh-CN"
      ? "调整寄存器浏览器宽度"
      : "Resize register browser",
  );
}
