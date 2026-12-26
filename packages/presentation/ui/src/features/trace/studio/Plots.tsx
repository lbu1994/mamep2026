import { Fragment, useState, useRef, useLayoutEffect } from "react";
import Dropdown from "antd/es/dropdown";
import { useTranslation } from "react-i18next";
import { Plot } from "./Plot";
import { Columns } from "./Columns";
import { margins } from "./scales";
import { time } from "./channels";
import type { View } from "./useView";

function Track({ view, group }: { view: View; group: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(true);
  const [settings, configure] = useState(false);
  const { t } = useTranslation();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry) show(entry.isIntersecting);
      },
      { root: el.parentElement },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const items = [
    { key: "axes", label: t("trace.axisOptions"), onClick: () => configure(true) },
    {
      key: "zoom",
      label: t(view.expanded === group ? "trace.restore" : "trace.maximize"),
      onClick: () => view.toggleGroup(group),
    },
    {
      key: "reset",
      label: t("trace.reset"),
      onClick: () => {
        view.patch({ heights: {} });
        view.reset();
      },
    },
  ];
  return (
    <Dropdown trigger={["contextMenu"]} menu={{ items }}>
      <div
        ref={ref}
        data-group={group}
        className="ts-track"
        style={{ flexGrow: view.profile.heights?.[group] ?? 1 }}
      >
        {visible && <Plot {...{ view, group }} channels={view.channels.filter((c) => c.group === group)} />}
        {settings && <Columns view={view} close={() => configure(false)} />}
      </div>
    </Dropdown>
  );
}

function Timeline({ view }: { view: View }) {
  const { axis, range } = view;
  const { left, right } = margins(view);
  const ref = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resize(entry.contentRect.width);
    });
    observer.observe(el);
    function wheel(e: WheelEvent) {
      const plot = el?.parentElement?.querySelector(".ts-plot");
      if (plot && !e.shiftKey) {
        e.preventDefault();
        plot.dispatchEvent(
          new WheelEvent("wheel", { ctrlKey: true, clientX: e.clientX, deltaY: e.deltaY, cancelable: true }),
        );
      }
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  const count = Math.max(2, Math.floor(width / (axis === "timestamp" ? 145 : 100)));
  return (
    <div ref={ref} className="ts-timeline" style={{ marginLeft: left, marginRight: right }}>
      {Array.from({ length: count + 1 }, (_, i) => {
        const v = range.start + ((range.end - range.start) * i) / count;
        return (
          <span key={i} style={{ left: (100 * i) / count + "%" }}>
            {axis === "elapsed"
              ? Number((v / 1000).toFixed(3)) + " s"
              : axis === "no"
                ? Math.round(v)
                : time(v)}
          </span>
        );
      })}
    </div>
  );
}

export function Plots({ view }: { view: View }) {
  const groups = [...new Set(view.channels.map((c) => c.group))].sort((a, b) => a - b);
  const { left, right } = margins(view);
  const heights = view.profile.heights ?? {};
  const visibleGroups = groups.includes(view.expanded ?? 0) ? [view.expanded] : groups;
  return (
    <div className="ts-plots">
      <div className="ts-stack" style={{ minWidth: left + right + 150 }}>
        {visibleGroups.map((group, i) => {
          if (group === null) return null;
          const above = visibleGroups[i - 1];
          return (
            <Fragment key={group}>
              {above && <Divider {...{ view, above, group, heights }} />}
              <Track {...{ view, group }} />
            </Fragment>
          );
        })}
        <Timeline view={view} />
      </div>
    </div>
  );
}

function Divider({
  view,
  above,
  group,
  heights,
}: {
  view: View;
  above: number;
  group: number;
  heights: Record<string, number>;
}) {
  const { t } = useTranslation();
  const total = (heights[above] ?? 1) + (heights[group] ?? 1);
  const share = (heights[above] ?? 1) / total;
  function move(fraction: number) {
    const first = Math.max(0.01, Math.min(total - 0.01, total * Math.min(0.9, Math.max(0.1, fraction))));
    view.patch({ heights: { ...heights, [above]: first, [group]: Math.max(0.01, total - first) } });
  }
  return (
    <div
      role="separator"
      aria-valuenow={Math.round(share * 100)}
      aria-label={t("trace.resize")}
      title={t("trace.equal")}
      className="ts-grip"
      tabIndex={0}
      onDoubleClick={() => view.patch({ heights: {} })}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          move(share + (e.key === "ArrowUp" ? -0.05 : 0.05));
        }
      }}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        const el = e.currentTarget;
        if (!el.hasPointerCapture(e.pointerId)) return;
        const prev = el.previousElementSibling?.getBoundingClientRect(),
          next = el.nextElementSibling?.getBoundingClientRect();
        if (prev && next) move((e.clientY - prev.top) / (next.bottom - prev.top));
      }}
    />
  );
}
