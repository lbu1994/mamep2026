import { TraceNumber } from "../controls/TraceNumber";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LeftOutlined, RightOutlined, CloseOutlined } from "@ant-design/icons";
import type { Capture } from "../capture";
import type { View } from "../useView";
import { sample } from "../measurement";
import { operators, type Operator, type Hit } from "./search";

function Jump({ view }: { view: View }) {
  const { t } = useTranslation();
  const [axis, change] = useState<"no" | "elapsed" | "timestamp">("no");
  const [target, set] = useState("");
  const number = axis === "timestamp" ? Date.parse(target) : Number(target);
  const row =
    target && Number.isFinite(number)
      ? axis === "no"
        ? sample(view.rows, number)
        : view.rows.find((r) => r[axis] >= number)
      : undefined;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (row) view.select(row);
      }}
    >
      <select
        aria-label={t("trace.hitMode")}
        value={axis}
        onChange={(e) => {
          change(
            e.target.value === "timestamp" ? "timestamp" : e.target.value === "elapsed" ? "elapsed" : "no",
          );
          set("");
        }}
      >
        <option value="no">{t("trace.no")}</option>
        {view.clock !== "no" && <option value="elapsed">{t("trace.elapsed")} ms</option>}
        {view.clock === "wall" && <option value="timestamp">{t("trace.clock")}</option>}
      </select>
      {axis === "timestamp" ? (
        <input
          aria-label={t("trace.hitTarget")}
          type="datetime-local"
          step="any"
          value={target}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <TraceNumber
          inline
          label={t("trace.hitTarget")}
          step="any"
          value={target}
          onChange={(input) => set(input.value)}
        />
      )}
      <button className="ts-primary" disabled={!row}>
        {t("trace.hitJump")}
      </button>
    </form>
  );
}
const symbols = [" >", " ≥", " <", " ≤", " =", " ≠"];
export function Find({ capture, view }: { capture: Capture; view: View }) {
  const { t } = useTranslation();
  const search = view.search;

  const [id, pick] = useState(search.query?.channel.id ?? capture.channels[0]?.id);
  const [op, compare] = useState<Operator>(search.query?.op ?? "gte");
  const [low, setLow] = useState(search.query?.low ?? 0),
    [high, setHigh] = useState(search.query?.high ?? 100);
  const [unit, setUnit] = useState<"ms" | "points">(search.query?.unit ?? "points");
  const [min, setMin] = useState(search.query?.min ?? 1);
  const [lost, error] = useState(false);
  const range = ["inside", "outside", "enter", "exit"].includes(op);
  const channel = capture.channels.find((c) => c.id === id);
  const valid = channel && (!range || high >= low) && Number.isSafeInteger(min) && min > 0;
  function go(hit?: Hit) {
    if (!hit) return;
    const a = sample(view.rows, hit.first),
      b = sample(view.rows, hit.last);
    error(!a || !b);
    if (!a || !b) return;
    search.select(hit.id);
    view.choose(a, b);
    if (a[view.axis] < view.range.start || b[view.axis] > view.range.end) {
      const pad = Math.max(1, (b[view.axis] - a[view.axis]) * 0.1);
      view.setRange({ start: a[view.axis] - pad, end: b[view.axis] + pad });
    }
  }
  function run(live: boolean) {
    if (!valid) return;
    if (!live) capture.freeze();
    search.start({ op, low, high, unit, min, channel }, live ? undefined : view.rows);
    if (!live) go(search.hits[0]);
    capture.refresh();
  }
  return (
    <section className="th-find">
      <div className="th-row">
        <div className="ts-segments">
          {(["search", "jump"] as const).map((p) => (
            <button key={p} aria-pressed={p === view.panel} onClick={() => view.showPanel(p)}>
              {t(p === "search" ? "trace.searchTitle" : "trace.hitJump")}
            </button>
          ))}
        </div>
        {view.panel === "jump" ? (
          <Jump view={view} />
        ) : (
          <>
            <select aria-label={t("trace.hitChannel")} value={id} onChange={(e) => pick(e.target.value)}>
              {capture.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              aria-label={t("trace.hitCond")}
              value={op}
              onChange={(e) => compare(operators.find((o) => o === e.target.value) ?? "gte")}
            >
              {operators.map((k, i) => (
                <option key={k} value={k}>
                  {symbols[i] ?? t("trace.hit" + k[0]?.toUpperCase() + k.slice(1))}
                </option>
              ))}
            </select>
            {op !== "missing" && (
              <TraceNumber
                inline
                label={t("trace.hitValue")}
                value={low}
                onChange={(input) => setLow(Number(input.value))}
              />
            )}
            {range && (
              <TraceNumber
                inline
                label={t("trace.hitMax")}
                value={high}
                onChange={(input) => setHigh(Number(input.value))}
              />
            )}
            <TraceNumber
              label={t("trace.hitMin")}
              min={1}
              value={min}
              onChange={(input) => setMin(Number(input.value))}
            />
            <select
              value={unit}
              aria-label={t("trace.hitMin")}
              onChange={(e) => setUnit(e.target.value === "ms" ? "ms" : "points")}
            >
              <option value="points">{t("trace.points")}</option>
              {view.clock !== "no" && <option>ms</option>}
            </select>
            <button className="ts-primary" disabled={!valid || !view.rows.length} onClick={() => run(false)}>
              {t("trace.searchNow")}
            </button>
            {!capture.archive && (
              <button
                aria-pressed={search.live}
                disabled={!search.live && (!valid || !capture.active)}
                onClick={() => {
                  if (search.live) {
                    search.stop();
                    capture.refresh();
                  } else run(true);
                }}
              >
                {t(search.live ? "trace.watchStop" : "trace.watchNow")}
              </button>
            )}
          </>
        )}
        <button aria-label={t("connection.cancel")} onClick={() => view.showPanel(null)}>
          <CloseOutlined />
        </button>
      </div>
      <Results
        {...{ view, lost, go }}
        clear={() => {
          search.clear();
          error(false);
          capture.refresh();
        }}
      />{" "}
    </section>
  );
}

function Results({
  view,
  lost,
  go,
  clear,
}: {
  view: View;
  lost: boolean;
  go: (hit?: Hit) => void;
  clear: () => void;
}) {
  const { t } = useTranslation();
  const search = view.search;
  const index = search.hits.findIndex((h) => h.id === search.selected);
  const hit = search.hits[index] ?? search.hits.at(-1);
  const n = search.hits.length;
  return (
    <>
      {" "}
      {search.query && (
        <div className="th-row th-results">
          <strong>
            {t("trace.hitList")} · {search.total}
          </strong>
          {search.total > n && t("trace.hitKeep")}
          {hit ? (
            <>
              <button
                aria-label={t("trace.hitPrev")}
                onClick={() => go(search.hits[((index < 0 ? n : index) - 1 + n) % n])}
              >
                <LeftOutlined />
              </button>
              <select
                aria-label={t("trace.hitList")}
                value={hit.id}
                onChange={(e) => go(search.hits.find((h) => h.id === Number(e.target.value)))}
              >
                {search.hits.map((h) => (
                  <option key={h.id} value={h.id}>
                    #{h.first} – #{h.last}
                  </option>
                ))}
              </select>
              <button aria-label={t("trace.hitNext")} onClick={() => go(search.hits[(index + 1) % n])}>
                <RightOutlined />
              </button>
              {view.clock !== "no" && (
                <span>
                  {hit.start.toFixed(1)} – {hit.end.toFixed(1)} ms · Δt {(hit.end - hit.start).toFixed(1)} ms
                </span>
              )}
              <span>
                Min {hit.min ?? "—"} · Max {hit.max ?? "—"}
              </span>
            </>
          ) : (
            t("trace.hitEmpty")
          )}
          {lost && t("trace.hitLost")}
          <button onClick={clear}>{t("trace.hitReset")}</button>
        </div>
      )}
    </>
  );
}
