import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CloseOutlined, LeftOutlined, RightOutlined, DeleteOutlined } from "@ant-design/icons";
import type { View, Marker } from "./useView";
import { color, valueOfCell, display } from "./channels";
import { statistics, metrics, subset, precision, delta, sample } from "./measurement";

function Cursor({ view, id }: { view: View; id: Marker }) {
  const { t } = useTranslation();
  const row = sample(view.rows, view[id]);
  return (
    <button
      className={"ts-cursor ts-" + id}
      aria-label={t("trace.cursor") + " " + id.toUpperCase()}
      aria-pressed={view.active === id}
      title={t("trace.cursorHint")}
      onClick={() => {
        view.arm(id);
        if (!row && view.rows.length) {
          const target = id === "a" ? view.rows[0] : view.rows.at(-1);
          if (target) view.select(target, id);
        }
      }}
    >
      <strong>{id.toUpperCase()}</strong>
      {row ? "#" + row.no : "—"}
    </button>
  );
}
function Measurements({ view }: { view: View }) {
  const { t } = useTranslation();
  const a = sample(view.rows, view.a),
    b = sample(view.rows, view.b);
  const diff = useMemo(() => delta(view.rows, a, b), [view.rows, a, b]);
  return (
    <>
      <div className="ts-measures">
        <Cursor view={view} id="a" />
        <Cursor view={view} id="b" />
        <button aria-label={t("trace.previous")} onClick={() => view.move(-1)}>
          <LeftOutlined />
        </button>
        <button aria-label={t("trace.next")} onClick={() => view.move(1)}>
          <RightOutlined />
        </button>
        <button aria-label={t("trace.erase")} onClick={view.erase}>
          <DeleteOutlined />
        </button>
        {diff ? (
          <>
            <span>
              ΔN <b>{diff.no}</b>
            </span>
            {view.axis !== "no" && (
              <>
                <span>
                  Δt <b>{precision(diff.elapsed, 2)} ms</b>
                </span>
                {view.clock === "wall" && (
                  <>
                    <span>
                      {t("trace.wall")} <b>{diff.wall} ms</b>
                    </span>
                    <span>
                      {t("trace.gap")} <b>{precision(diff.interruption, 2)} ms</b>
                    </span>
                  </>
                )}
              </>
            )}
          </>
        ) : (
          <span>{t("trace.cursorHint")}</span>
        )}
      </div>
      <div className="ts-measurements">
        {view.channels.map((c) => {
          const av = a?.cells.get(c.id),
            bv = b?.cells.get(c.id);
          const x = valueOfCell(c, av),
            y = valueOfCell(c, bv);
          return (
            <article key={c.id}>
              <strong>
                <i style={{ background: color(c) }} />
                {c.name} {c.unit}
              </strong>
              <span>
                A <b>{display(c, av)}</b>
              </span>
              <span>
                B <b>{display(c, bv)}</b>
              </span>
              <span>
                ΔY <b>{precision(x === null || y === null ? null : y - x, c.digits)}</b>
              </span>
            </article>
          );
        })}
      </div>
    </>
  );
}
function Statistics({ view }: { view: View }) {
  const { t } = useTranslation();
  const { scope } = view.profile;
  const {
    rows: data,
    a,
    b,
    axis,
    range: { start, end },
    profile: { channels },
  } = view;
  const rows = useMemo(
    () => subset({ rows: data, axis, range: { start, end }, a, b }, scope),
    [data, axis, start, end, a, b, scope],
  );
  const results = useMemo(
    () => channels.filter((c) => c.visible).map((c) => ({ c, result: statistics(rows, c) })),
    [channels, rows],
  );
  return (
    <>
      <div className="ts-measures">
        <div className="ts-scope">
          {(["all", "visible", "cursors"] as const).map((s) => (
            <button key={s} aria-pressed={scope === s} onClick={() => view.patch({ scope: s })}>
              {t("trace." + s + "Range")}
            </button>
          ))}
        </div>
        <span>
          {rows.length
            ? "#" + rows[0]?.no + " – #" + rows.at(-1)?.no
            : scope === "cursors"
              ? t("trace.needBoth")
              : "—"}
        </span>
      </div>
      <div className="ts-metrics">
        <table>
          <thead>
            <tr>
              <th>{t("trace.channels")}</th>
              {metrics.map((m) => (
                <th key={m}>{t("trace." + (m === "missing" ? "missingCount" : m))}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {results.map(({ c, result }) => (
              <tr key={c.id}>
                <th>
                  <i style={{ background: color(c) }} />
                  {c.name} {c.unit}
                </th>
                {metrics.map((m) => (
                  <td key={m} data-metric={m}>
                    {precision(result[m], m === "valid" || m === "missing" ? 0 : c.digits)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
export function Analysis({ view }: { view: View }) {
  const { t } = useTranslation();
  const kind = view.profile.analysis;
  if (!kind) return null;
  return (
    <section className="ts-analysis" aria-label={t("trace." + kind)}>
      <button
        className="ts-dismiss"
        aria-label={t("trace.collapse")}
        onClick={() => view.patch({ analysis: null })}
      >
        <CloseOutlined />
      </button>
      {kind === "measure" ? <Measurements view={view} /> : <Statistics view={view} />}
    </section>
  );
}
