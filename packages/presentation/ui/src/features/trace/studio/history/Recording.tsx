import { TraceNumber } from "../controls/TraceNumber";
import { useOverlayClose } from "../../../../shared/overlay/overlay-close";
import { useTraceDisk } from "../useTraceDisk";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Modal from "antd/es/modal";
import { useAppStore } from "../../../../state/app-store";
import type { Capture } from "../capture";
import type { View } from "../useView";
import { defaults, type Options } from "./recorder";

export function Recording({ capture, view, close }: { capture: Capture; view: View; close: () => void }) {
  useOverlayClose(true, close);
  const host = useAppStore((s) => s.host);
  const { t } = useTranslation();
  const recorder = capture.recorder;
  const [options, set] = useState(view.profile.recording ?? defaults(host?.platform === "android"));
  const [format, select] = useState(view.profile.format);
  const edit = (patch: Partial<Options>) => set({ ...options, ...patch });
  const port = useTraceDisk(host);
  const valid =
    options.limit <= options.global &&
    [options.mb, options.minutes, options.limit, options.global, options.free].every(
      (n) => n > 0 && n <= 100000,
    );
  const enabled = !!port && capture.active;
  function accept() {
    if (recorder.running) recorder.stop();
    else {
      view.patch({ recording: options, format });
      if (enabled && port)
        void recorder.open(port, options, (capture.sheet?.name ?? "") + "_" + view.profile.name);
    }
    close();
  }
  return (
    <Modal
      rootClassName="ts-modal"
      open
      width={570}
      title={t("trace.recordTitle")}
      onCancel={close}
      cancelText={t("connection.cancel")}
      okText={t(recorder.running ? "trace.recordStop" : enabled ? "trace.recordStart" : "trace.save")}
      okButtonProps={{ disabled: !valid || (recorder.busy && !recorder.running) }}
      onOk={accept}
    >
      <fieldset className="ts-dialog ts-export th-dialog" disabled={recorder.busy}>
        <section>
          <label>
            {t("trace.recordFormat")}
            <select
              value={options.format}
              onChange={(e) => edit({ format: e.target.value === "csv" ? "csv" : "mtrace" })}
            >
              <option value="mtrace">.mtrace</option>
              <option value="csv">CSV</option>
            </select>
          </label>
          {options.format === "csv" && (
            <label>
              {t("trace.format")}
              <select
                value={format}
                onChange={(e) =>
                  select(e.target.value === "raw" ? "raw" : e.target.value === "both" ? "both" : "value")
                }
              >
                {["value", "raw", "both"].map((k) => (
                  <option key={k} value={k}>
                    {t("trace." + k)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t("trace.recordSplit")}
            <select
              value={options.split}
              onChange={(e) =>
                edit({
                  split: e.target.value === "size" ? "size" : e.target.value === "time" ? "time" : "none",
                })
              }
            >
              <option value="size">{t("trace.recordSize")}</option>
              <option value="time">{t("trace.recordTime")}</option>
              <option value="none">{t("trace.recordNone")}</option>
            </select>
          </label>
          {options.split !== "none" && (
            <TraceNumber
              label={t(options.split === "time" ? "trace.recordMinutes" : "trace.recordMegabytes")}
              min={1}
              max={100000}
              value={options.split === "time" ? options.minutes : options.mb}
              onChange={(input) =>
                edit({ [options.split === "time" ? "minutes" : "mb"]: Number(input.value) })
              }
            >
              {options.split === "time" ? "min" : "MB"}
            </TraceNumber>
          )}
        </section>
        <section>
          {(["limit", "global", "free"] as const).map((key) => (
            <TraceNumber
              key={key}
              label={t("trace.record" + key.charAt(0).toUpperCase() + key.slice(1))}
              min={0.01}
              max={100000}
              step={0.1}
              value={options[key]}
              onChange={(input) => edit({ [key]: Number(input.value) })}
            >
              GB
            </TraceNumber>
          ))}
          <label>
            {t("trace.recordPolicy")}
            <select
              value={options.policy}
              onChange={(e) =>
                edit({
                  policy:
                    e.target.value === "stop" ? "stop" : e.target.value === "cycle" ? "cycle" : "memory",
                })
              }
            >
              <option value="memory">{t("trace.recordMemory")}</option>
              <option value="stop">{t("trace.recordHalt")}</option>
              <option value="cycle">{t("trace.recordCycle")}</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={options.reuse}
              onChange={(e) => edit({ reuse: e.target.checked })}
            />
            {t("trace.recordReuse")}
          </label>
          <p>{t("trace.recordNotice")}</p>
        </section>
        <section>
          <strong>{t("trace.rec_" + recorder.state)}</strong> {(recorder.bytes / 1048576).toFixed(2)} MB · #
          {recorder.committed}
          {recorder.backlog > 0 && (
            <p>
              {t("trace.recordPending")} · {recorder.backlog} · #
              {capture.history.total - recorder.backlog + 1}
            </p>
          )}
          {(!port || !capture.active) && <p>{t(port ? "trace.recordNeed" : "trace.recordUnavailable")}</p>}
        </section>
      </fieldset>
    </Modal>
  );
}
