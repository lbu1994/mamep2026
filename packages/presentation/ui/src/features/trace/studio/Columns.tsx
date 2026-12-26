import { useOverlayClose } from "../../../shared/overlay/overlay-close";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Modal from "antd/es/modal";
import type { TraceScale } from "@mamep2026/domain";
import { axisFor } from "./scales";
import type { View } from "./useView";
import { valueOfCell } from "./channels";
import { subset } from "./measurement";
import { ticks } from "./series";

export function Columns({ view, close }: { view: View; close: () => void }) {
  useOverlayClose(true, close);
  const { t } = useTranslation();
  const [columns, select] = useState(view.profile.columns);
  const [scales, set] = useState(() => [
    ...new Map(
      view.profile.channels.map((c) => [c.group + "-" + (c.axisId ?? 1), axisFor(view, c)]),
    ).values(),
  ]);
  function update(target: TraceScale, patch: Partial<TraceScale>) {
    set(scales.map((s) => (s === target ? { ...s, ...patch } : s)));
  }
  function fit(s: TraceScale) {
    const members = view.profile.channels.filter((c) => c.group === s.group && (c.axisId ?? 1) === s.id);
    let min = Infinity,
      max = -Infinity;
    for (const row of subset(view, "visible"))
      for (const c of members) {
        const y = valueOfCell(c, row.cells.get(c.id));
        if (y === null) continue;
        min = Math.min(min, y);
        max = Math.max(max, y);
      }
    const { bottom, top } = ticks(min, max);
    update(s, { lower: bottom, upper: top });
  }
  const invalid = scales.some(
    (s) =>
      s.lower !== null && (s.upper === null || !Number.isFinite(s.upper - s.lower) || s.lower >= s.upper),
  );
  return (
    <Modal
      cancelText={t("connection.cancel")}
      rootClassName="ts-modal"
      open
      title={t("trace.axisOptions")}
      onCancel={close}
      okText={t("trace.apply")}
      okButtonProps={{ disabled: invalid }}
      onOk={() => {
        view.patch({ scales, columns });
        close();
      }}
    >
      <div className="ts-dialog ts-export">
        <section>
          {t("trace.columns")}
          <div className="ts-export-list">
            {(["timestamp", "elapsed", "interval", "duration", "status"] as const).map((col) => (
              <label key={col}>
                <input
                  type="checkbox"
                  checked={columns.includes(col)}
                  onChange={() =>
                    select(columns.includes(col) ? columns.filter((c) => c !== col) : [...columns, col])
                  }
                />
                {t("trace." + (col === "interval" ? "spacing" : col))}
              </label>
            ))}
          </div>
        </section>
        {scales.map((s) => (
          <section key={s.group + "-" + s.id}>
            <header>
              {t("trace.group")} {s.group} · Y{s.id}
              <select
                aria-label={t("trace.axisSide")}
                value={s.side}
                onChange={(e) => update(s, { side: e.target.value === "left" ? "left" : "right" })}
              >
                <option value="left">{t("trace.left")}</option>
                <option value="right">{t("trace.right")}</option>
              </select>
              <button onClick={() => fit(s)}>{t("trace.fit")}</button>
            </header>
            <label>
              {t("trace.fixed")}
              <input
                type="checkbox"
                checked={s.lower !== null}
                onChange={(e) => (e.target.checked ? fit(s) : update(s, { lower: null, upper: null }))}
              />
            </label>
            {s.lower !== null &&
              (["lower", "upper"] as const).map((k) => (
                <label key={k}>
                  {t("trace." + k)}
                  <input
                    type="number"
                    step="any"
                    value={Number.isFinite(s[k]) ? (s[k] ?? "") : ""}
                    onChange={(e) => update(s, { [k]: e.target.valueAsNumber })}
                  />
                </label>
              ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}
