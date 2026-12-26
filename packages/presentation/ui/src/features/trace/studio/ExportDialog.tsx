import { useOverlayClose } from "../../../shared/overlay/overlay-close";
import { archiveFile } from "./history/archive";
import { newRowId } from "@mamep2026/domain";
import App from "antd/es/app";
import { useEffect, useRef, useState } from "react";
import Modal from "antd/es/modal";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../state/app-store";
import type { Capture } from "./capture";
import type { View } from "./useView";
import { subset, type Scope } from "./measurement";
import { csvGroup, saveGroup } from "./csv";
import type { ValueMode } from "./Readings";

function freezeSource(capture: Capture, view: View, protect: boolean) {
  const { history, journal } = capture;
  let rows = view.rows;
  if (protect && history.isFrozen) {
    const last = rows.at(-1)?.no ?? 0;
    rows = [...rows, ...history.liveRows.filter((r) => r.no > last)];
  }
  return {
    ...view,
    rows,
    channels: capture.channels,
    taskId: capture.taskId,
    events: capture.archive?.events ?? (protect ? journal.allNotes : journal.notes.slice()),
    token: journal.token(capture.taskId, rows[0]?.no ?? 0, rows.at(-1)?.no ?? 0),
  };
}
type Source = ReturnType<typeof freezeSource>;
function Choices({
  source,
  selected,
  set,
}: {
  source: Source;
  selected: string[];
  set: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <header>
        {t("trace.channels")} · {selected.length}/{source.channels.length}
        <button onClick={() => set(source.channels.map((c) => c.id))}>{t("trace.selectAll")}</button>
        <button onClick={() => set(source.channels.filter((c) => c.visible).map((c) => c.id))}>
          {t("trace.visibleOnly")}
        </button>
        <button onClick={() => set([])}>{t("trace.selectNone")}</button>
      </header>
      <div className="ts-export-list">
        {source.channels.map((c) => (
          <label key={c.id}>
            <input
              type="checkbox"
              checked={selected.includes(c.id)}
              onChange={(e) =>
                set(e.target.checked ? [...selected, c.id] : selected.filter((id) => id !== c.id))
              }
            />
            {c.name}
          </label>
        ))}
      </div>
    </section>
  );
}
function Formats({
  format,
  setFormat,
  stats,
  include,
}: {
  format: ValueMode;
  setFormat: (v: ValueMode) => void;
  stats: boolean;
  include: (v: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <label>
        {t("trace.format")}
        <select value={format} onChange={(e) => setFormat(e.target.value as ValueMode)}>
          {["value", "raw", "both"].map((f) => (
            <option key={f} value={f}>
              {t("trace." + f)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("trace.includeStats")}
        <input type="checkbox" checked={stats} onChange={(e) => include(e.target.checked)} />
      </label>
      <p>.csv · .json · .events.csv {stats && " · .statistics.csv"}</p>
    </section>
  );
}
function exportName(n: number) {
  return "Trace_" + n + "_" + Date.now();
}
function RangeOptions({
  protect,
  source,
  scope,
  change,
  from,
  to,
  start,
  end,
  rows,
}: {
  protect: boolean;
  source: Source;
  scope: Scope;
  change: (s: Scope) => void;
  from: (s: string) => void;
  to: (s: string) => void;
  start: string;
  end: string;
  rows: View["rows"];
}) {
  const { t } = useTranslation();
  return (
    <section>
      <label>
        {t("trace.range")}
        <select
          disabled={protect}
          value={scope}
          onChange={(e) => {
            const key = e.target.value as Scope;
            change(key);
            from(String(source.rows[0]?.[key === "time" ? "elapsed" : "no"] ?? 0));
            to(String(source.rows.at(-1)?.[key === "time" ? "elapsed" : "no"] ?? 0));
          }}
        >
          {(["all", "visible", "cursors", "numbers", "time"] as const).map((key) => (
            <option key={key} value={key} disabled={key === "time" && source.clock === "no"}>
              {t("trace." + key + "Range")}
            </option>
          ))}
        </select>
      </label>
      {(scope === "numbers" || scope === "time") && (
        <label>
          <input
            aria-label={t("trace.from")}
            type="number"
            value={start}
            onChange={(e) => from(e.target.value)}
          />{" "}
          —{" "}
          <input aria-label={t("trace.to")} type="number" value={end} onChange={(e) => to(e.target.value)} />
        </label>
      )}
      <p>
        {rows.length
          ? "#" + rows[0]?.no + " – #" + rows.at(-1)?.no + " · " + rows.length + " " + t("trace.points")
          : t(scope === "cursors" ? "trace.needBoth" : "trace.invalid")}
      </p>
    </section>
  );
}
export function ExportDialog({
  kind = "csv",
  view,
  capture,
  protect,
  close,
}: {
  kind?: "csv" | "mtrace" | "mview";
  view: View;
  capture: Capture;
  protect: boolean;
  close: (saved: boolean) => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  function report(text: string) {
    if (!protect) {
      show(text);
      return;
    }
    void message.warning(text);
    close(false);
  }
  const [source] = useState(() => freezeSource(capture, view, protect));
  const [scope, change] = useState<Scope>("all");
  const [format, setFormat] = useState<ValueMode>(protect ? "both" : "value");
  const [start, from] = useState(String(source.rows[0]?.no ?? 1)),
    [end, to] = useState(String(source.rows.at(-1)?.no ?? 1));
  const [stats, include] = useState(false);
  const [selected, set] = useState(source.channels.map((c) => c.id));
  const [busy, working] = useState(false),
    [notice, show] = useState("");
  const controller = useRef<AbortController | null>(null);
  function cancel() {
    controller.current?.abort();
    close(false);
  }
  useOverlayClose(true, cancel);
  useEffect(() => () => controller.current?.abort(), []);
  const host = useAppStore((s) => s.host);
  const rows = subset(source, scope, Number(start), Number(end));
  const channels = source.channels.filter((c) => selected.includes(c.id));
  const disabled =
    (scope === "numbers" && (!Number.isSafeInteger(Number(start)) || !Number.isSafeInteger(Number(end)))) ||
    !host ||
    busy ||
    !channels.length ||
    !rows.length ||
    !start ||
    !end;
  async function save(folder: boolean) {
    if (!host || disabled) return;
    const request = new AbortController();
    controller.current = request;
    working(true);
    show("");
    try {
      const files = buildFiles(source, kind, capture, rows, channels, format, stats);
      const result =
        folder && host.saveTraceGroup
          ? await host.saveTraceGroup(files, request.signal)
          : await saveGroup(
              host,
              files,
              host.platform === "browser" || host.platform === "winform",
              request.signal,
            );
      if (request.signal.aborted) return;
      if (result.state === "saved" && result.completed === files.length) {
        if (
          kind !== "mview" &&
          rows.length === source.rows.length &&
          channels.length === source.channels.length
        )
          capture.journal.confirm(source.token);
        void message.success(t("trace.saved"));
        close(!capture.dirty);
        return;
      }
      report(
        t("trace." + (result.state === "saved" ? "failed" : result.state), {
          count: result.completed,
          total: files.length,
        }),
      );
    } catch (error) {
      report(
        t(error instanceof RangeError ? "trace.tooLarge" : "trace.failed", {
          count: 0,
          total: kind !== "csv" ? 1 : stats ? 4 : 3,
        }),
      );
    } finally {
      working(false);
    }
  }
  return (
    <Modal
      cancelText={t("connection.cancel")}
      open
      width={550}
      rootClassName="ts-modal"
      title={
        t(kind === "mview" ? "trace.viewSave" : kind === "mtrace" ? "trace.archiveSave" : "trace.export") +
        " \u00b7 " +
        source.profile.name
      }
      maskClosable={false}
      onCancel={cancel}
      okText={t(host?.saveTraceGroup ? "trace.folder" : kind === "csv" ? "trace.export" : "trace.save")}
      okButtonProps={{ disabled, loading: busy }}
      onOk={() => void save(true)}
      footer={(nodes) => (
        <>
          {host?.saveTraceGroup && (
            <button className="ant-btn ts-download" disabled={disabled} onClick={() => void save(false)}>
              {t("trace.download")}
            </button>
          )}
          {nodes}
        </>
      )}
    >
      <fieldset className="ts-dialog ts-export" disabled={busy}>
        {kind !== "mview" ? (
          <>
            {" "}
            <RangeOptions {...{ protect, source, scope, change, from, to, start, end, rows }} />
            {!protect && <Choices {...{ source, selected, set }} />}
          </>
        ) : (
          <section>
            {capture.archive?.refs.map((ref) => (
              <p key={ref.fileId}>{ref.name}</p>
            ))}
            {t("trace.historyHint")}
          </section>
        )}
        {kind === "csv" && <Formats {...{ format, setFormat, stats, include }} />}
        <p>
          {t("trace.private")} {kind === "csv" && format === "value" && t("trace.convertedOnly")}
        </p>
        {notice && <p role="status">{notice}</p>}
      </fieldset>
    </Modal>
  );
}

function buildFiles(
  source: Source,
  kind: "csv" | "mtrace" | "mview",
  capture: Capture,
  rows: View["rows"],
  channels: Source["channels"],
  format: ValueMode,
  stats: boolean,
) {
  const base = exportName(source.profile.number);
  const data = { ...source, rows, channels, format, stats, sheetId: capture.sheetId };
  const valid = (n: number | null) => (rows.some((r) => r.no === n) ? n : null);
  return kind !== "csv"
    ? [
        archiveFile(
          { ...data, taskId: kind === "mtrace" ? "export-" + newRowId() : data.taskId },
          base,
          {
            event: capture.archive?.event,
            clock: source.clock,
            a: valid(source.a),
            b: valid(source.b),
            range: source.range,
          },
          kind === "mview" ? capture.archive?.refs : undefined,
          capture.archive?.start,
        ),
      ]
    : csvGroup(data, base);
}
