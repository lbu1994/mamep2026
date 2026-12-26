import { useOverlayClose } from "../../../shared/overlay/overlay-close";
import { traceUnavailableReason } from "../trace-availability";
import { editProfile } from "./registry";
import { useState } from "react";
import Modal from "antd/es/modal";
import { useTranslation } from "react-i18next";
import { traceCapacity, traceReservation } from "@mamep2026/application";
import { useAppStore } from "../../../state/app-store";
import type { Capture } from "./capture";
import { available, matches, type Channel } from "./channels";

interface DialogProps {
  capture: Capture;
  close: () => void;
}
export function Picker({ capture, close, replace }: DialogProps & { replace?: Channel }) {
  useOverlayClose(true, close);
  const { t } = useTranslation();
  const [filter, search] = useState("");
  const [selected, select] = useState<string[]>([]);
  const resolver = useAppStore((s) => s.dataTypeResolver);
  const sheet = capture.sheet;
  if (!sheet) return null;
  const rows = sheet.rows.filter((r) => r.addressValue !== null);
  const filtered = rows.filter((r) =>
    [r.name, r.addressDraft, r.dataType].join(" ").toLowerCase().includes(filter.toLowerCase()),
  );
  const max = replace ? 1 : 32 - capture.channels.length;
  return (
    <Modal
      cancelText={t("connection.cancel")}
      open
      rootClassName="ts-modal"
      title={t("trace.add") + " · " + sheet.name}
      onCancel={close}
      okText={t("trace.add") + " (" + selected.length + ")"}
      okButtonProps={{ disabled: !selected.length }}
      onOk={() => {
        if (
          capture.add(
            rows.filter((r) => selected.includes(r.rowId)),
            replace,
          )
        )
          close();
      }}
    >
      <div className="ts-dialog">
        {replace && <p>{t("trace.rebindHint")}</p>}
        <input
          type="search"
          aria-label={t("trace.filter")}
          placeholder={t("trace.filter")}
          value={filter}
          onChange={(e) => search(e.target.value)}
        />
        <div className="ts-choices">
          {filtered.map((row) => {
            const checked = selected.includes(row.rowId);
            const reason = traceUnavailableReason(row);
            const disabled =
              !available(sheet, row, resolver) ||
              capture.channels.some((c) => c.rowId === row.rowId && matches(c, row)) ||
              (!checked && selected.length >= max);
            return (
              <label key={row.rowId} title={reason ? t(reason) : undefined}>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={checked}
                  onChange={() =>
                    select(checked ? selected.filter((id) => id !== row.rowId) : [...selected, row.rowId])
                  }
                />
                <strong>{row.name || "R" + row.addressDraft}</strong>
                <code>{row.addressDraft}</code>
                <span>{row.dataType}</span>
              </label>
            );
          })}
          {!filtered.length && <p>{t("trace.noRows")}</p>}
        </div>
        {capture.error && <p role="alert">{t("trace." + capture.error)}</p>}
      </div>
    </Modal>
  );
}

export function Preferences({ capture, close }: DialogProps) {
  useOverlayClose(true, close);
  const { t } = useTranslation();
  const [config, set] = useState(capture.config);
  const [waitSeconds, wait] = useState(capture.profile?.waitSeconds ?? 0);
  const [log, logging] = useState(capture.profile?.log ?? "errors");
  const { current, defaults, max, usedMB, reservedMB } = capture.memory;
  const [limits, change] = useState(current);
  const [error, warn] = useState(false);
  const locked = capture.history.length > 0;
  return (
    <Modal
      cancelText={t("connection.cancel")}
      open
      rootClassName="ts-modal"
      title={t("trace.settings")}
      onCancel={close}
      okText={t("trace.apply")}
      onOk={() => {
        if (
          Number.isInteger(waitSeconds) &&
          waitSeconds >= 0 &&
          waitSeconds <= 86400 &&
          capture.configure(config, limits)
        ) {
          editProfile(capture.id, { waitSeconds, log });
          close();
        } else warn(true);
      }}
    >
      <div className="ts-dialog">
        <label>
          {t("trace.interval")} (ms)
          <input
            type="number"
            min={1}
            max={60000}
            disabled={locked && config.unit === "seconds"}
            value={config.interval}
            onChange={(e) => set({ ...config, interval: Number(e.target.value) })}
          />
        </label>
        <label>
          {t("trace.mode")}
          <select
            disabled={locked}
            value={config.mode}
            onChange={(e) =>
              set({
                ...config,
                mode: e.target.value === "single" ? "single" : "continuous",
              })
            }
          >
            <option value="continuous">{t("trace.continuous")}</option>
            <option value="single">{t("trace.single")}</option>
          </select>
        </label>
        <label>
          {t("trace.bufferSize")}
          <input
            type="number"
            min={1}
            max={10000000}
            disabled={locked}
            value={config.limit}
            onChange={(e) => set({ ...config, limit: Number(e.target.value) })}
          />
          <select
            aria-label={t("trace.capacityUnit")}
            disabled={locked}
            value={config.unit}
            onChange={(e) =>
              set({
                ...config,
                unit: e.target.value === "seconds" ? "seconds" : "points",
              })
            }
          >
            <option value="points">{t("trace.points")}</option>
            <option value="seconds">{t("trace.seconds")}</option>
          </select>
        </label>
        <p>
          {t("trace.estimate")} ·{" "}
          {config.unit === "points"
            ? ((config.limit * config.interval) / 1000).toFixed(2) + " s"
            : traceCapacity(config) - 1 + " " + t("trace.points")}{" "}
          · {(traceReservation(config, capture.channels) / 1048576).toFixed(2)} MB
        </p>
        {locked && <p>{t("trace.locked")}</p>}
        <details className="ts-budget">
          <summary>{t("trace.advanced")}</summary>
          <label>
            {t("trace.waitSeconds")}
            <input
              type="number"
              min={0}
              max={86400}
              value={waitSeconds}
              onChange={(e) => wait(e.target.valueAsNumber)}
            />
          </label>
          <label>
            {t("trace.log")}
            <select
              value={log}
              onChange={(e) =>
                logging(e.target.value === "all" ? "all" : e.target.value === "off" ? "off" : "errors")
              }
            >
              {["all", "errors", "off"].map((val) => (
                <option key={val} value={val}>
                  {t("trace." + val)}
                </option>
              ))}
            </select>
          </label>
        </details>
        <details className="ts-budget">
          <summary>{t("trace.memory")}</summary>
          <p>{t("trace.usage", { used: usedMB.toFixed(2), reserved: reservedMB.toFixed(2) })}</p>
          {(["windowMB", "totalMB"] as const).map((key) => (
            <label key={key}>
              {t("trace." + key)} (MB)
              <input
                type="number"
                min={key === "windowMB" ? 16 : 32}
                max={key === "windowMB" ? max : 2 * max}
                value={limits[key]}
                onChange={(e) => change({ ...limits, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
          <button type="button" onClick={() => change(defaults)}>
            {t("trace.defaults")}
          </button>
        </details>
        {error && <p role="alert">{t(capture.error === "budget" ? "trace.budget" : "trace.invalid")}</p>}
      </div>
    </Modal>
  );
}
export function Editor({ capture, channel, close }: DialogProps & { channel: Channel }) {
  useOverlayClose(true, close);
  const { t } = useTranslation();
  const [next, set] = useState(channel);
  return (
    <Modal
      cancelText={t("connection.cancel")}
      open
      rootClassName="ts-modal"
      title={t("trace.edit") + " · R" + channel.address}
      onCancel={close}
      okText={t("trace.apply")}
      okButtonProps={{
        disabled:
          !next.name.trim() ||
          ![next.offset, next.scale].every(Number.isFinite) ||
          !Number.isInteger(next.axisId ?? 1) ||
          (next.axisId ?? 1) < 1 ||
          (next.axisId ?? 1) > 32 ||
          !Number.isInteger(next.group) ||
          next.group < 1 ||
          next.group > 32,
      }}
      onOk={() => {
        capture.update(capture.channels.map((c) => (c === channel ? next : c)));
        close();
      }}
    >
      <div className="ts-dialog">
        <label>
          {t("trace.name")}
          <input maxLength={80} value={next.name} onChange={(e) => set({ ...next, name: e.target.value })} />
        </label>
        <label>
          {t("trace.unit")}
          <input maxLength={20} value={next.unit} onChange={(e) => set({ ...next, unit: e.target.value })} />
        </label>
        {(["scale", "offset", "group"] as const).map((key) => (
          <label key={key}>
            {t("trace." + key)}
            <input
              type="number"
              step={key === "group" ? 1 : "any"}
              value={Number.isFinite(next[key]) ? next[key] : ""}
              onChange={(e) => set({ ...next, [key]: e.target.valueAsNumber })}
            />
          </label>
        ))}
        <label>
          {t("trace.axisId")}
          <input
            type="number"
            min={1}
            max={32}
            value={next.axisId ?? 1}
            onChange={(e) => set({ ...next, axisId: Number(e.target.value) })}
          />
        </label>
        <label>
          {t("trace.traceWidth")}
          <select value={next.stroke ?? 2} onChange={(e) => set({ ...next, stroke: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          {t("trace.digits")}
          <select value={next.digits} onChange={(e) => set({ ...next, digits: Number(e.target.value) })}>
            <option value={-1}>{t("trace.auto")}</option>
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </label>
        <label>
          {t("trace.enabled")}
          <input
            type="checkbox"
            checked={next.enabled}
            onChange={() => set({ ...next, enabled: !next.enabled })}
          />
        </label>
      </div>
    </Modal>
  );
}
