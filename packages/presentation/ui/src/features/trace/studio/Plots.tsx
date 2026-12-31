import type { TracePlot } from "@mamep2026/domain";
import { DownOutlined, RightOutlined, MoreOutlined } from "@ant-design/icons";
import Modal from "antd/es/modal";

import { plotted, plotPatch } from "./plot-layout";
import { Fragment, useState, useRef, useLayoutEffect } from "react";
import Dropdown from "antd/es/dropdown";
import { useTranslation } from "react-i18next";
import { Plot } from "./Plot";
import { Columns } from "./Columns";
import { margins } from "./scales";
import { color, time, type Channel } from "./channels";
import type { View } from "./useView";

function Track({ view, plot }: { view: View; plot: TracePlot }) {
  const { t } = useTranslation();
  const group = plot.id;
  const ref = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(true);
  const [settings, configure] = useState(false);
  const [removing, remove] = useState(false);
  const index = view.plots.indexOf(plot);
  const all = plotted(view.profile, plot);
  const channels = all.filter((c) => c.visible);
  const name = plot.name || t("trace.group") + " " + group;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => show(!!entry?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  function move(delta: number) {
    const plots = [...view.plots];
    plots.splice(index, 1);
    plots.splice(index + delta, 0, plot);
    view.patch({ plots });
  }
  const items = [
    {
      key: "choose",
      label: t("trace.chooseChannels"),
      onClick: () => view.editPlot(group),
    },
    {
      key: "axes",
      label: t("trace.axisOptions"),
      onClick: () => configure(true),
    },
    {
      key: "up",
      label: t("trace.moveUp"),
      disabled: index === 0,
      onClick: () => move(-1),
    },
    {
      key: "down",
      label: t("trace.moveDown"),
      disabled: index === view.plots.length - 1,
      onClick: () => move(1),
    },
    {
      key: "zoom",
      label: t(view.expanded === group ? "trace.restore" : "trace.maximize"),
      disabled: plot.collapsed && view.expanded !== group,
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
    {
      key: "remove",
      danger: true,
      label: t("trace.removePlot"),
      onClick: () => remove(true),
    },
  ];
  return (
    <Dropdown trigger={["contextMenu"]} menu={{ items }}>
      <div
        ref={ref}
        className="ts-track"
        data-group={group}
        data-fold={plot.collapsed}
        style={{
          flexGrow: plot.collapsed ? 0 : (view.profile.heights?.[group] ?? 1),
        }}
      >
        <TrackHeader {...{ view, plot, name, items, all }} />
        {!plot.collapsed &&
          visible &&
          (channels.length ? (
            <Plot {...{ view, group, channels }} />
          ) : (
            <div className="ts-blank">{t(all.length ? "trace.hidden" : "trace.noMembers")}</div>
          ))}
        {settings && <Columns view={view} close={() => configure(false)} />}
        {removing && (
          <Modal
            open
            rootClassName="ts-modal"
            title={t("trace.removePlot") + " · " + name}
            onCancel={() => remove(false)}
            cancelText={t("connection.cancel")}
            okText={t("trace.removePlot")}
            okButtonProps={{ danger: true }}
            onOk={() => {
              if (view.expanded === group) view.toggleGroup(group);
              view.patch(
                plotPatch(
                  view.profile,
                  view.plots.filter((p) => p !== plot),
                ),
              );
            }}
          >
            {t("trace.removePlotHint")}
          </Modal>
        )}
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
  const groups = view.plots;
  const { left, right } = margins(view);
  const heights = view.profile.heights ?? {};
  const visibleGroups = view.expanded === null ? groups : groups.filter((p) => p.id === view.expanded);
  return (
    <div className="ts-plots">
      <div className="ts-stack" style={{ minWidth: left + right + 150 }}>
        {!groups.length && <NoPlots view={view} />}
        {visibleGroups.map((plot, i) => {
          const group = plot.id;
          const above = visibleGroups[i - 1];
          return (
            <Fragment key={group}>
              {above && !above.collapsed && !plot.collapsed && (
                <Divider {...{ view, above: above.id, group, heights }} />
              )}
              <Track {...{ view, plot }} />
            </Fragment>
          );
        })}
        <Timeline view={view} />
      </div>
    </div>
  );
}

function NoPlots({ view }: { view: View }) {
  const { t } = useTranslation();
  return (
    <div className="ts-empty">
      <button className="ts-primary" onClick={() => view.editPlot(0)}>
        {t("trace.newPlot")}
      </button>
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

function TrackHeader({
  view,
  plot,
  name,
  items,
  all,
}: {
  all: Channel[];
  view: View;
  plot: TracePlot;
  name: string;
  items: { key: string; label: string; onClick: () => void; danger?: boolean; disabled?: boolean }[];
}) {
  const { t } = useTranslation();
  const group = plot.id;
  return (
    <div className="ts-trackbar">
      <button
        aria-expanded={!plot.collapsed}
        aria-label={name}
        onClick={() =>
          view.patch({
            plots: view.plots.map((p) => (p === plot ? { ...p, collapsed: !p.collapsed } : p)),
          })
        }
      >
        {plot.collapsed ? <RightOutlined /> : <DownOutlined />}
      </button>
      <strong title={name}>{name}</strong>
      <div className="ts-tags">
        {all.map((c) => (
          <span
            className="ts-tag"
            key={c.id}
            title={c.name}
            data-muted={!c.visible}
            style={{ color: color(c) }}
          >
            {String(view.profile.channels.findIndex((v) => v.id === c.id) + 1).padStart(2, "0")}
          </span>
        ))}
      </div>
      <button
        className="ts-choose"
        aria-label={t("trace.chooseChannels")}
        onClick={() => view.editPlot(group)}
      >
        {t("trace.chooseChannels")}
        <DownOutlined />
      </button>
      <Dropdown trigger={["click"]} menu={{ items }}>
        <button aria-label={name + " " + t("trace.more")}>
          <MoreOutlined />
        </button>
      </Dropdown>
    </div>
  );
}
