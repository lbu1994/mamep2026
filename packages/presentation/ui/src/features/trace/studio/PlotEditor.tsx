import type { TracePlot } from "@mamep2026/domain";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Modal from "antd/es/modal";
import { useOverlayClose } from "../../../shared/overlay/overlay-close";
import { color, type Channel } from "./channels";
import { assign, emptyPlot, plotPatch, sides, without, type Side } from "./plot-layout";
import type { View } from "./useView";

export function PlotEditor({ view }: { view: View }) {
  const { t } = useTranslation();
  const close = () => view.editPlot(null);
  useOverlayClose(true, close);
  const current = view.plots.find((p) => p.id === view.editingPlot);
  const [draft, set] = useState(() => current ?? emptyPlot(view.plots));
  const [bulkConflict, warn] = useState(false);
  const [query, filter] = useState("");
  const channels = view.profile.channels;
  const shown = channels.filter((c) =>
    (c.name + " R" + c.address + " " + c.unit).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selected = (c: Channel) => sides.find((key) => draft[key].includes(c.id));
  const blocked = shown.some((c) => !selected(c) && !assign(draft, c, channels));
  function bulk(enable: boolean) {
    let result = draft;
    for (const c of shown) {
      if (!enable) result = without(result, c.id);
      else if (!selected(c)) {
        const next = assign(result, c, channels);
        if (!next) {
          warn(true);
          return;
        }
        result = next;
      }
    }
    warn(false);
    set(result);
  }
  function save() {
    const value = { ...draft, name: draft.name.trim(), collapsed: false };
    const plots = current ? view.plots.map((p) => (p === current ? value : p)) : [...view.plots, value];
    view.patch(plotPatch(view.profile, plots));
    if (view.expanded !== null && !current) view.toggleGroup(view.expanded);
    close();
    requestAnimationFrame(() =>
      document
        .getElementById("window-" + view.profile.id)
        ?.querySelector('.ts-track[data-group="' + value.id + '"]')
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  return (
    <Modal
      open
      rootClassName="ts-modal"
      title={t(current ? "trace.chooseChannels" : "trace.newPlot")}
      onCancel={close}
      cancelText={t("connection.cancel")}
      okText={t(current ? "trace.apply" : "trace.createPlot")}
      onOk={save}
    >
      <div className="ts-dialog ts-plot-editor">
        <label>
          {t("trace.plotName")}
          <input
            maxLength={80}
            placeholder={t("trace.group") + " " + draft.id}
            value={draft.name}
            onChange={(e) => set({ ...draft, name: e.target.value })}
          />
        </label>
        <header>
          {t("trace.channels")} {draft.left.length + draft.right.length}/{channels.length}
          <button onClick={() => bulk(true)} disabled={blocked}>
            {t("trace.selectAll")}
          </button>
          <button onClick={() => bulk(false)}>{t("trace.selectNone")}</button>
        </header>
        {channels.length > 8 && (
          <input
            type="search"
            aria-label={t("trace.findChannel")}
            placeholder={t("trace.findChannel")}
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        )}
        <div className="ts-pool">
          {shown.map((c) => (
            <Choice
              key={c.id}
              {...{ c, channels, draft }}
              set={(p) => {
                warn(false);
                set(p);
              }}
              side={selected(c)}
            />
          ))}
        </div>
        {(blocked || bulkConflict) && (
          <div className="ts-limit" role="status">
            {t("trace.axisLimit")}
          </div>
        )}
        <small>{t("trace.plotHint")}</small>
      </div>
    </Modal>
  );
}

function Choice({
  c,
  channels,
  draft,
  set,
  side,
}: {
  c: Channel;
  channels: Channel[];
  draft: TracePlot;
  set: (p: TracePlot) => void;
  side: Side | undefined;
}) {
  const { t } = useTranslation();
  const next = side ? without(draft, c.id) : assign(draft, c, channels);
  return (
    <div className="ts-choice">
      <label title={next ? c.name : t("trace.axisLimit")}>
        <input type="checkbox" checked={!!side} disabled={!next} onChange={() => next && set(next)} />
        <b className="ts-tag" style={{ color: color(c) }}>
          {String(channels.indexOf(c) + 1).padStart(2, "0")}
        </b>
        <span>{c.name}</span>
        <small>
          R{c.address} {c.unit}
        </small>
        {!c.visible && <small>{t("trace.notVisible")}</small>}
      </label>
      {side && (
        <select
          aria-label={c.name + " " + t("trace.axisSide")}
          value={side}
          onChange={(e) => {
            const updated = assign(draft, c, channels, e.target.value === "right" ? "right" : "left");
            if (updated) set(updated);
          }}
        >
          {sides.map((key) => (
            <option key={key} value={key} disabled={!assign(draft, c, channels, key)}>
              {t("trace." + key)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
