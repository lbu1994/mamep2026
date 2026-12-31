import { Band } from "./trigger/Band";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TraceFrame } from "@mamep2026/application";
import { color, valueOfCell, type Channel } from "./channels";
import type { View } from "./useView";
import type { Layout } from "./scales";
import { plotAxes, changeAxis } from "./scales";
import { points, visible, type Range } from "./series";
import { sample } from "./measurement";
function Line({
  series,
  scale,
  stroke,
  markers,
}: {
  series: ReturnType<typeof points>;
  scale: (n: number) => number;
  stroke: number;
  markers: boolean;
}) {
  return (
    <g>
      {series.paths.map((path) => (
        <g key={path[0]?.order}>
          <path
            d={path.map((pt, i) => (i ? "L" : "M") + pt.x.toFixed(2) + " " + scale(pt.y).toFixed(2)).join("")}
            stroke="currentColor"
            fill="none"
            strokeWidth={stroke}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {(markers || path.length === 1) &&
            path.map((pt) => (
              <circle key={pt.order} cx={pt.x} cy={scale(pt.y)} r="2.8" fill="currentColor" />
            ))}
        </g>
      ))}
    </g>
  );
}

function Graph({
  layout,
  view,
  data,
  box,
}: {
  layout: Layout;
  view: View;
  data: TraceFrame[];
  box: number[] | null;
}) {
  const { groups, width, height, left } = layout;
  const { range, axis } = view;
  const span = range.end - range.start;
  const x = (value: number) => (width * (value - range.start)) / span;
  const a = sample(view.rows, view.a),
    b = sample(view.rows, view.b);
  const count = Math.max(2, Math.floor(width / (axis === "timestamp" ? 145 : 100)));
  const difference = a && b ? b[axis] - a[axis] : null;
  const markers = [
    { key: "a", row: a },
    { key: "b", row: b },
    { key: "", row: sample(data, view.preview) },
  ];
  return (
    <svg width="100%" height="100%" aria-hidden>
      <g transform={`translate(${left},20)`}>
        <Grid {...{ view, layout, x, count }} />
        <Band {...{ view, x, width, height }} />
        <svg width={width} height={height} overflow="hidden">
          {a && b && (
            <rect
              x={x(Math.min(a[axis], b[axis]))}
              width={Math.abs(x(a[axis]) - x(b[axis]))}
              height={height}
              fill="var(--ant-color-primary)"
              opacity=".10"
            />
          )}
          {groups.map(({ lines, scale }) =>
            lines.map(({ c, series }) => (
              <g key={c.id} style={{ color: color(c) }} data-signal={c.name}>
                <Line
                  stroke={c.stroke ?? 2}
                  series={series}
                  scale={scale}
                  markers={data.length * 13 < width}
                />
              </g>
            )),
          )}
          {box && (
            <rect
              x={Math.min(...box)}
              width={Math.max(...box) - Math.min(...box)}
              height={height}
              opacity=".2"
              fill="var(--ant-color-primary)"
            />
          )}
        </svg>
        <LineTags layout={layout} view={view} />
        {difference !== null && width > 180 && (
          <text x={width / 2} y={-6} textAnchor="middle" style={{ fill: "var(--action)", fontWeight: 600 }}>
            {axis === "no" ? "\u0394N " : "\u0394t "}
            {Number(difference.toFixed(2))}
            {axis === "no" ? "" : " ms"}
          </text>
        )}
        {markers.map(({ key, row }) => {
          if (
            !row ||
            row[axis] < range.start ||
            row[axis] > range.end ||
            (!key && (a?.no === row.no || b?.no === row.no))
          )
            return null;
          const cx = x(row[axis]);
          const ink = key === "a" ? "var(--marker-a)" : key === "b" ? "var(--marker-b)" : "var(--quiet)";
          return (
            <g key={key} transform={`translate(${cx},0)`}>
              <line
                y2={height}
                stroke={ink}
                strokeWidth={view.active === key ? 2 : 1}
                strokeDasharray={key ? undefined : "4 3"}
              />
              {groups.map(({ lines, scale }) =>
                lines.map(({ c }) => {
                  const val = valueOfCell(c, row.cells.get(c.id));
                  if (val === null || scale(val) < 0 || scale(val) > height) return null;
                  return (
                    <circle
                      key={c.id}
                      cy={scale(val)}
                      r="4.5"
                      stroke="var(--paper)"
                      strokeWidth="2"
                      fill={color(c)}
                    />
                  );
                }),
              )}
              <text
                y={key === "b" ? height - 8 : 14}
                x={cx > width / 2 ? -6 : 6}
                textAnchor={cx > width / 2 ? "end" : "start"}
                style={{
                  fill: ink,
                  fontWeight: 700,
                  paintOrder: "stroke",
                  stroke: "var(--paper)",
                  strokeWidth: 3,
                }}
              >
                {key.toUpperCase() + " #" + row.no}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
type Drag = {
  x: number;
  y: number;
  range: Range;
  kind: "a" | "b" | "box" | "pan";
  moved: boolean;
  scale?: Layout["groups"][number] | undefined;
};
export function Plot({ view, channels, group }: { view: View; channels: Channel[]; group: number }) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 600, height: 300 });
  const [box, setBox] = useState<number[] | null>(null);
  const drag = useRef<Drag | null>(null);
  const { rows, range, axis } = view;
  const span = range.end - range.start;
  const data = visible(rows, axis, range);
  const layout = plotAxes(view, channels, data, size.width, size.height);
  const { width, height, left, groups } = layout;
  const axisAt = (x: number) =>
    groups.find((g) => (g.axis.side === "left" ? x < g.x && x >= g.x - 67 : x > g.x && x <= g.x + 67));
  const coords = (e: React.PointerEvent<HTMLDivElement>) =>
    e.clientX - e.currentTarget.getBoundingClientRect().left - left;
  const at = (x: number) => range.start + (span * x) / width;
  function nearest(x: number) {
    const value = at(x);
    return data.reduce<TraceFrame | undefined>(
      (best, row) => (!best || Math.abs(row[axis] - value) < Math.abs(best[axis] - value) ? row : best),
      undefined,
    );
  }
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) resize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const zoom = (e: WheelEvent) => {
      if (e.shiftKey || !rows.length) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect(),
        x = e.clientX - rect.left - left;
      const scale = e.ctrlKey ? undefined : axisAt(x);
      const ratio = e.deltaY < 0 ? 0.8 : 1.25;
      if (scale) {
        const anchor = scale.top - ((scale.top - scale.bottom) * (e.clientY - rect.top - 20)) / height;
        const lower = anchor + (scale.bottom - anchor) * ratio,
          upper = anchor + (scale.top - anchor) * ratio;
        if (Number.isFinite(upper - lower) && upper > lower)
          changeAxis(view, { ...scale.axis, lower, upper });
        return;
      }
      const factor = view.frozen ? Math.min(1, Math.max(0, x / width)) : 1;
      const anchor = range.start + span * factor;
      const length = Math.min(
        Math.max(1, span * ratio),
        Math.max(1, (rows.at(-1)?.[axis] ?? 0) - (rows[0]?.[axis] ?? 0)),
      );
      view.setRange({ start: anchor - length * factor, end: anchor + length * (1 - factor) });
    };
    el.addEventListener("wheel", zoom, { passive: false });
    return () => el.removeEventListener("wheel", zoom);
  });
  return (
    <div
      ref={container}
      className="ts-plot"
      data-group={group}

      role="img"
      aria-label={channels.map((c) => c.name).join(", ")}
      tabIndex={0}
      onDoubleClick={(e) => {
        const scale = axisAt(e.clientX - e.currentTarget.getBoundingClientRect().left - left);
        if (scale) changeAxis(view, { ...scale.axis, lower: null, upper: null });
        else view.toggleGroup(group);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const x = coords(e);
        const hit = (["a", "b"] as const).find((k) => {
          const row = sample(rows, view[k]);
          return row && (Math.abs(row[axis] - at(x)) * width) / span < 7;
        });
        drag.current = {
          x,
          y: e.clientY,
          range,
          kind: e.ctrlKey ? "b" : (hit ?? (e.shiftKey ? "box" : "pan")),
          moved: false,
          scale: axisAt(x),
        };
      }}
      onPointerMove={(e) => {
        const d = drag.current,
          x = coords(e);
        if (!d) {
          view.hover(x < 0 || x > width ? null : (nearest(x)?.no ?? null));
          return;
        }
        if (d.scale) {
          const s = d.scale,
            dy = ((e.clientY - d.y) * (s.top - s.bottom)) / height;
          changeAxis(view, { ...s.axis, lower: s.bottom + dy, upper: s.top + dy });
          return;
        }
        if (Math.abs(x - d.x) < 4 && !d.moved) return;
        d.moved = true;
        view.freeze();
        if (d.kind === "box") {
          setBox([d.x, x]);
          return;
        }
        if (d.kind !== "pan") {
          const row = nearest(x);
          if (row) view.select(row, d.kind);
          return;
        }
        const delta = ((d.x - x) * span) / width;
        view.setRange({ start: d.range.start + delta, end: d.range.end + delta });
      }}
      onPointerLeave={() => view.hover(null)}
      onPointerCancel={() => {
        drag.current = null;
        setBox(null);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        setBox(null);
        if (!d || d.scale) return;
        const x = coords(e),
          row = nearest(x);
        if (!d.moved && row) view.select(row, d.kind === "b" ? "b" : "a");
        if (d.moved && d.kind === "box" && Math.abs(x - d.x) > 3)
          view.setRange({ start: at(Math.min(x, d.x)), end: at(Math.max(x, d.x)) }, true);
      }}
    >
      <div className="ts-divisions">
        {groups.map((g) => (
          <span key={g.axis.id} data-side={g.axis.side}>
            {t("trace." + g.axis.side)} {Number(g.step.toPrecision(5))} {g.lines[0]?.c.unit}
            {t("trace.perDivision")}
            {g.axis.lower !== null ? " •" : ""}
          </span>
        ))}
      </div>
      <Graph {...{ layout, view, data, box }} />
      {!rows.length && <div className="ts-message">{t("trace.wait")}</div>}
    </div>
  );
}

function Grid({
  view,
  layout,
  x,
  count,
}: {
  view: View;
  layout: Layout;
  x: (n: number) => number;
  count: number;
}) {
  const { groups, width, height } = layout;
  const { axis, range } = view;
  return (
    <>
      {" "}
      {view.search.hits.map((hit) => {
        const first = sample(view.rows, hit.first),
          last = sample(view.rows, hit.last);
        if (!first || !last || last[axis] < range.start || first[axis] > range.end) return null;
        const start = Math.max(0, x(first[axis]));
        return (
          <rect
            key={hit.id}
            x={start}
            width={Math.max(3, Math.min(width, x(last[axis])) - start)}
            height={height}
            fill="var(--signal-3)"
            opacity={hit.id === view.search.selected ? 0.25 : 0.11}
          />
        );
      })}
      {groups.map(({ axis, x: pos, step, bottom, count, scale }, index) => (
        <g key={axis.id}>
          {Array.from({ length: count + 1 }, (_, i) => {
            const value = bottom + i * step;
            return (
              <g key={i} transform={`translate(0,${scale(value)})`}>
                {!index && <line className="ts-grid" x2={width} />}
                <text
                  x={pos + (axis.side === "left" ? -8 : 8)}
                  dy={4}
                  textAnchor={axis.side === "left" ? "end" : "start"}
                >
                  {Number(value.toPrecision(6))}
                </text>
              </g>
            );
          })}
        </g>
      ))}
      {Array.from({ length: count + 1 }, (_, i) => {
        return (
          <g key={i} transform={`translate(${(width * i) / count},0)`}>
            <line className="ts-grid" y2={height} />
          </g>
        );
      })}
    </>
  );
}

function LineTags({ layout, view }: { layout: Layout; view: View }) {
  const ends = layout.groups
    .flatMap((g) =>
      g.lines.flatMap(({ c, series }) => {
        const last = series.paths.at(-1)?.at(-1);
        if (!last || last.x < layout.width - 16) return [];
        const y = g.scale(last.y);
        return y >= 0 && y <= layout.height ? [{ c, y }] : [];
      }),
    )
    .sort((a, b) => a.y - b.y);
  const tags = [];
  let previous = -15;
  for (const [index, { c, y }] of ends.entries()) {
    const target = Math.max(previous + 15, Math.min(y, layout.height - (ends.length - 1 - index) * 15));
    if (target > layout.height) break;
    previous = target;
    tags.push(
      <text key={c.id} x={layout.width + 4} y={target + 4} style={{ fill: color(c), fontWeight: 600 }}>
        {String(view.profile.channels.findIndex((v) => v.id === c.id) + 1).padStart(2, "0")}
      </text>,
    );
  }
  return <g>{tags}</g>;
}
