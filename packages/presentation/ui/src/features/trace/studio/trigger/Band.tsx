import type { View } from "../useView";
import { sample } from "../measurement";

export function Band({
  view,
  x,
  width,
  height,
}: {
  view: View;
  x: (v: number) => number;
  width: number;
  height: number;
}) {
  const records = view.event ? [view.event] : view.trigger.shots.map((s) => s.info);
  const { axis, range, rows } = view;
  return (
    <>
      {records.map((info, index) => {
        const first = sample(rows, info.first) ?? rows[0],
          last = sample(rows, info.last) ?? rows.at(-1);
        if (
          !first ||
          !last ||
          first.no > info.last ||
          last.no < info.first ||
          first[axis] > range.end ||
          last[axis] < range.start
        )
          return null;
        const start = Math.max(0, x(first[axis])),
          end = Math.min(width, x(last[axis]));
        const combined = info.a.no === info.b.no;
        return (
          <g className="tt-band" key={info.ordinal} data-trigger={info.ordinal}>
            <rect
              x={start}
              y={0}
              width={Math.max(1, end - start)}
              height={height}
              fill="currentColor"
              opacity={index ? 0.035 : 0.105}
            />
            {[info.a, info.b].map((p, i) => {
              const left = x(p[axis]);
              if (left < 0 || left > width) return null;
              return (
                <g key={i}>
                  <line
                    x1={left}
                    x2={left}
                    y2={height}
                    stroke="currentColor"
                    strokeDasharray={i ? "3 4" : undefined}
                    strokeWidth={index ? 1 : 1.75}
                  />
                  {!index && (!combined || !i) && (
                    <text x={Math.max(5, Math.min(width - 62, left + 6))} y={height - (i ? 43 : 24)}>
                      {combined ? "T · A/B" : i ? "T · B" : "T · A"}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </>
  );
}
