import { useOverlayClose } from "../../../../shared/overlay/overlay-close";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Modal from "antd/es/modal";
import { FolderOpenOutlined } from "@ant-design/icons";
import type { TraceSource } from "@mamep2026/platform-api";
import { traceReservation } from "@mamep2026/application";
import { useAppStore } from "../../../../state/app-store";
import type { Capture } from "../capture";
import { openHistory } from "../registry";
import { openTrace, type Archive } from "./archive";
import { inspectCsv, importCsv, initial, type Mapping } from "./import-csv";

type Groups = Awaited<ReturnType<typeof inspectCsv>>;
function Columns({ map, set, groups }: { map: Mapping; set: (v: Partial<Mapping>) => void; groups: Groups }) {
  const { t } = useTranslation();
  const group = groups[0];
  if (!group || group.meta) return null;
  return (
    <>
      <section>
        <label>
          {t("trace.historyClock")}
          <select value={map.time} onChange={(e) => set({ time: Number(e.target.value) })}>
            <option value="-1">{t("trace.no")}</option>
            <option value="-2">{t("trace.historyPeriod")}</option>
            {group.headers.map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {map.time === -2 && (
          <label>
            ms
            <input
              type="number"
              min="1"
              value={map.period}
              onChange={(e) => set({ period: Number(e.target.value) })}
            />
          </label>
        )}
        {map.time >= 0 && (
          <>
            <select
              aria-label={t("trace.historyClock")}
              value={map.seconds ? "s" : "ms"}
              onChange={(e) => set({ seconds: e.target.value === "s" })}
            >
              <option>ms</option>
              <option>s</option>
            </select>
            <label>
              <input type="checkbox" checked={map.sort} onChange={(e) => set({ sort: e.target.checked })} />
              {t("trace.historySort")}
            </label>
          </>
        )}
        <label>
          {t("trace.historyUnit")}
          <input maxLength={60} value={map.unit} onChange={(e) => set({ unit: e.target.value })} />
        </label>
        <label>
          <input type="checkbox" checked={map.hex} onChange={(e) => set({ hex: e.target.checked })} /> HEX
        </label>
      </section>
      <section>
        <strong>
          {t("trace.historyMapping")} · {map.selected.filter((i) => i !== map.time).length}
        </strong>
        <div className="th-columns">
          {group.headers.map((name, i) => {
            const used = map.selected.includes(i);
            return (
              <label key={i}>
                <input
                  type="checkbox"
                  checked={used && map.time !== i}
                  disabled={
                    map.time === i || (!used && map.selected.filter((x) => x !== map.time).length >= 32)
                  }
                  onChange={() =>
                    set({ selected: used ? map.selected.filter((n) => n !== i) : [...map.selected, i] })
                  }
                />
                <b>{name}</b>
                <span>{group.preview.map((row) => row[i]).join(" · ")}</span>
              </label>
            );
          })}
        </div>
      </section>
    </>
  );
}
function useHistoryDialog(capture: Capture, close: () => void) {
  const { t } = useTranslation();
  const host = useAppStore((s) => s.host);
  const [files, choose] = useState<readonly TraceSource[]>(capture.archive?.files ?? []);
  const [map, update] = useState(capture.archive?.mapping ?? initial);
  const [groups, inspect] = useState<Groups>([]);
  const [start, skip] = useState(
      (capture.archive?.start ?? 0) + (capture.archive?.more ? capture.archive.rows.length : 0),
    ),
    [limit, cap] = useState(10000);
  const [preview, show] = useState<Archive | null>(null);
  const [message, warn] = useState(""),
    [busy, wait] = useState(false);
  const ref = useRef<AbortController | null>(null);
  const hasCsv = files.some((f) => /\.csv$/i.test(f.name));
  useEffect(() => {
    const request = new AbortController();
    ref.current = request;
    if (hasCsv) {
      void inspectCsv(files, map.separator, request.signal)
        .then((result) => {
          if (request.signal.aborted) return;
          inspect(result);
          if (files !== capture.archive?.files || !capture.archive.mapping)
            update((old) => ({ ...old, selected: (result[0]?.headers ?? []).slice(0, 32).map((_, i) => i) }));
        })
        .catch(() => {
          if (!request.signal.aborted) warn(t("trace.historyError"));
        });
    }
    return () => request.abort();
  }, [files, map.separator, hasCsv, t, capture.archive]);
  function set(change: Partial<Mapping>) {
    if (change.separator) inspect([]);
    update({ ...map, ...change });
    show(null);
    warn("");
  }
  async function read() {
    const signal = ref.current?.signal;
    const profile = capture.profile;
    if (!signal || !profile) return;
    if (preview) {
      try {
        openHistory(preview, capture.sheetId);
        close();
      } catch {
        warn(t("trace.historyLimit"));
      }
      return;
    }
    wait(true);
    warn("");
    try {
      const { current, reservedMB } = capture.memory;
      const bytes = 1048576 * Math.min(current.windowMB, current.totalMB - reservedMB);
      const result = hasCsv
        ? await importCsv(
            files,
            groups,
            map,
            profile,
            useAppStore.getState().dataTypeResolver,
            signal,
            start,
            limit,
            bytes,
          )
        : await openTrace(files, signal, start, limit, bytes);
      if (signal.aborted) return;
      const mb =
        traceReservation(
          { ...result.profile.config, unit: "points", limit: result.rows.length },
          result.profile.channels,
        ) / 1048576;
      const memory = capture.memory;
      if (mb > memory.current.windowMB || mb + memory.reservedMB > memory.current.totalMB) throw RangeError();
      show(result);
    } catch (error) {
      if (!signal.aborted)
        warn(
          error instanceof RangeError
            ? t("trace.historyLimit")
            : error instanceof Error && error.message.startsWith("time:")
              ? t("trace.historyTime") + " · " + error.message.slice(5)
              : t("trace.historyError"),
        );
    } finally {
      if (!signal.aborted) wait(false);
    }
  }
  return {
    t,
    host,
    files,
    choose,
    map,
    update,
    groups,
    start,
    skip,
    limit,
    cap,
    preview,
    show,
    message,
    warn,
    busy,
    hasCsv,
    set,
    read,
    inspect,
  };
}
export function HistoryDialog({ capture, close }: { capture: Capture; close: () => void }) {
  useOverlayClose(true, close);
  const {
    t,
    host,
    files,
    choose,
    map,
    update,
    groups,
    start,
    skip,
    limit,
    cap,
    preview,
    show,
    message,
    warn,
    busy,
    hasCsv,
    set,
    read,
    inspect,
  } = useHistoryDialog(capture, close);
  return (
    <Modal
      rootClassName="ts-modal"
      open
      width={640}
      title={t("trace.archiveOpen")}
      onCancel={close}
      cancelText={t("connection.cancel")}
      okText={t(preview ? "trace.historyAccept" : "trace.historyRead")}
      okButtonProps={{
        loading: busy,
        disabled:
          !files.length ||
          (hasCsv && !groups.length) ||
          !Number.isSafeInteger(start) ||
          start < 0 ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 100000 ||
          map.period <= 0 ||
          map.period > 86400000,
      }}
      onOk={() => void read()}
    >
      <fieldset className="ts-dialog ts-export th-dialog" disabled={busy}>
        <section>
          <label className="th-pick">
            <FolderOpenOutlined />
            {t("trace.historyPick")}
            <input
              type="file"
              multiple
              accept=".csv,.json,.mtrace,.mview"
              onChange={(e) => {
                try {
                  const files = host?.traceSources?.(Array.from(e.target.files ?? []));
                  if (!files) throw Error();
                  inspect([]);
                  show(null);
                  warn("");
                  choose(files);
                  skip(0);
                  update(initial);
                } catch {
                  warn(t("trace.historyError"));
                  show(null);
                }
              }}
            />
          </label>
          <span>
            {files[0]?.name ?? "MTRACE · MVIEW · CSV"} {files.length > 1 ? " + " + (files.length - 1) : ""}
          </span>
          <p>{t("trace.historyHint")}</p>
        </section>
        <section>
          {hasCsv && !groups[0]?.meta && (
            <label>
              {t("trace.historySep")}
              <select value={map.separator} onChange={(e) => set({ separator: e.target.value })}>
                {[",", ";", "\t", "|"].map((sep) => (
                  <option key={sep} value={sep}>
                    {sep === "\t" ? "Tab" : sep}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t("trace.historyStart")}
            <input
              type="number"
              min="0"
              value={start}
              onChange={(e) => {
                skip(Number(e.target.value));
                show(null);
              }}
            />
          </label>
          <label>
            {t("trace.historyCount")}
            <input
              type="number"
              min="1"
              max="100000"
              value={limit}
              onChange={(e) => {
                cap(Number(e.target.value));
                show(null);
              }}
            />
          </label>
        </section>
        <Columns {...{ map, set, groups }} />
        {preview && (
          <section role="status">
            <b>{preview.profile.name}</b> {preview.profile.channels.length} × {preview.rows.length}{" "}
            {t("trace.points")}{" "}
            <p>
              #{preview.rows[0]?.no} – #{preview.rows.at(-1)?.no}
            </p>
            {preview.incomplete && <strong>{t("trace.historyBroken")}</strong>}
            {preview.more && <p>{t("trace.historyMore")}</p>}
            {preview.issues && (
              <p>
                {t("trace.historyIssues")} · {preview.issues}
              </p>
            )}
          </section>
        )}
        {message && <strong role="alert">{message}</strong>}
      </fieldset>
    </Modal>
  );
}
