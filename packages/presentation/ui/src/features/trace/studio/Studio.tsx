import { Disclosure } from "./controls/Disclosure";
import { Find } from "./history/Find";
import { TriggerPanel } from "./trigger/TriggerPanel";
import { PlotEditor } from "./PlotEditor";
import "./history/history.css";
import { useProtection, saveProtectedTraces } from "./protection";
import { Columns } from "./Columns";
import { useEffect, useState, useSyncExternalStore } from "react";
import Modal from "antd/es/modal";
import { useTranslation } from "react-i18next";
import {
  LineChartOutlined,
  PlusOutlined,
  DashboardOutlined,
  DotChartOutlined,
  DatabaseOutlined,
  InfoCircleOutlined,
  PauseOutlined,
} from "@ant-design/icons";
import type { TraceProfile, SheetId } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { closeWindow } from "./registry";
import { Capture } from "./capture";
import { Plots } from "./Plots";
import { Readings } from "./Readings";
import { Sidebar } from "./Sidebar";
import { Picker, Preferences } from "./Dialogs";
import { PlotTools, Toolbar, type Action, type Mode } from "./Toolbar";
import { Window, Grip } from "./Window";
import { useView, type View } from "./useView";
import { Analysis } from "./Analysis";
import { ExportDialog } from "./ExportDialog";
import "./analysis.css";
import "./studio.css";
import "./panels.css";
import "./controls/controls.css";
import "./layout.css";
import "./controls/bars.css";

type Prompt = { action: "clear" | "close" | "play"; resume: boolean };
function Status({ capture, children }: { capture: Capture; children: React.ReactNode }) {
  const { t } = useTranslation();
  const { history, config, actual } = capture;
  const rec = capture.recorder;
  const error = capture.archive
    ? capture.archive.incomplete
      ? "historyBroken"
      : ""
    : rec.state !== "idle"
      ? "rec_" + rec.state
      : capture.error ||
        (capture.active ? (capture.interval > config.interval ? "reduced" : "") : capture.blocked);
  const state = t("trace." + (capture.archive ? "historical" : capture.status));
  const frozen = !capture.archive && history.isFrozen;
  const message = error && t("trace." + error);
  return (
    <footer className="ts-status">
      {children}
      <div className="ts-summary">
        <div className="ts-indicators" role="status">
          <span className="ts-state" data-active={capture.active}>
            {capture.status === "paused" && !capture.archive ? <PauseOutlined /> : <i />}
            <span>{state}</span>
          </span>
          {frozen && <span className="ts-frozen">{t("trace.frozen")}</span>}
          {message && <strong title={message}>{message}</strong>}
        </div>
        <Disclosure
          kind="info"
          label={t("trace.statusDetails")}
          trigger={
            <>
              <InfoCircleOutlined />
              <span>{t("trace.details")}</span>
            </>
          }
        >
          <span className="ts-message-detail">
            {[state, frozen && t("trace.frozen"), message].filter(Boolean).join(" · ")}
            {!capture.archive && capture.status === "paused" && !capture.blocked && (
              <span>{t("trace.pausedHint")}</span>
            )}
          </span>
          {!capture.archive && (
            <span className="th-speed">
              <DashboardOutlined /> {t("trace.actual")} <b>{actual == null ? "--" : Math.round(actual)} ms</b>
            </span>
          )}
          <span className="ts-points">
            <DotChartOutlined /> {t("trace.points")} <b>{history.total.toLocaleString()}</b>
          </span>
          {history.total > history.length && (
            <span>
              {t("trace.retained")} {history.length}
            </span>
          )}
          {rec.running && (
            <span>
              #{rec.committed} · {(rec.bytes / 1048576).toFixed(1)} MB
            </span>
          )}
          <span className="ts-memory">
            <DatabaseOutlined /> {t("trace.reserved")} <b>{(capture.bytes / 1048576).toFixed(1)} MB</b>
          </span>
        </Disclosure>
      </div>
    </footer>
  );
}

function Unsaved({
  prompt,
  confirm,
  capture,
  execute,
  exportNow,
}: {
  prompt: Prompt;
  confirm: (value: null) => void;
  capture: Capture;
  execute: (key: Prompt["action"]) => void;
  exportNow: (open: boolean | "mtrace") => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      cancelText={t("connection.cancel")}
      rootClassName="ts-modal"
      open
      title={t("trace.unsaved")}
      footer={(nodes) => (
        <>
          {nodes}
          {!capture.trigger.dirty && (
            <>
              <button className="ant-btn" onClick={() => exportNow(true)}>
                {t("trace.saveCsv")}
              </button>
              <button className="ant-btn ant-btn-primary" onClick={() => exportNow("mtrace")}>
                {t("trace.archiveSave")}
              </button>
            </>
          )}
        </>
      )}
      okButtonProps={{ danger: true }}
      okText={t("trace.discard")}
      onOk={() => {
        confirm(null);
        execute(prompt.action);
        if (prompt.action === "clear" && prompt.resume) capture.play();
      }}
      onCancel={() => {
        confirm(null);
        if (prompt.resume) capture.play();
      }}
    >
      {t(capture.trigger.dirty ? "trace.trPending" : "trace.unsavedHint")}
    </Modal>
  );
}
export default function Studio({
  profile,
  sheetId,
  layer,
}: {
  profile: TraceProfile;
  sheetId: SheetId;
  layer: number;
}) {
  const { id, number, mode, side } = profile;
  const [capture] = useState(() => new Capture(id, sheetId, profile));
  useSyncExternalStore(capture.subscribe, capture.snapshot);
  useAppStore((s) => s.connectionState);
  useAppStore((s) => s.workspace.sheets.find((sheet) => sheet.sheetId === sheetId));
  const [compact, resize] = useState(false);
  const protecting = useProtection((s) => s.saving === capture);
  const [exporting, exportNow] = useState<boolean | "mtrace">(false);
  const view = useView(capture, profile);
  useRecordingView(capture, view);
  const { reset } = view;
  const show = (side: boolean) => view.patch({ side });
  const [dialog, open] = useState<"settings" | "add" | "columns" | null>(null);
  const [prompt, confirm] = useState<Prompt | null>(null);

  const showSide = !!capture.channels.length && (side ?? !compact);
  const tools = { view, capture, action, side: showSide };
  useEffect(() => capture.mount(), [capture]);
  useUnloadGuard(capture);
  function execute(key: Prompt["action"]) {
    reset();
    if (key === "close") {
      capture.stop();
      closeWindow(id);
      return;
    }
    if (key === "clear") capture.clear();
    else capture.play();
  }
  function action(key: Action) {
    switch (key) {
      case "columns":
        open("columns");
        return;
      case "settings":
        open("settings");
        return;
      case "sidebar":
        show(!showSide);
        return;
      case "reset":
        reset();
        return;
      case "freeze":
        capture.freeze();
        return;
      case "live":
        reset();
        capture.live();
        return;
      case "stop":
        capture.stop();
        return;
      case "play":
        if (capture.active || capture.status === "waiting") {
          capture.pause();
          return;
        }
        if (capture.status === "paused") {
          capture.play();
          return;
        }
    }
    if (!capture.dirty) {
      execute(key);
      return;
    }
    const resume = capture.active;
    if (resume) capture.pause();
    if (capture.trigger.dirty) view.showPanel("records");
    confirm({ action: key, resume });
  }
  return (
    <Window
      capture={capture}
      layer={layer}
      number={number}
      close={() => action("close")}
      compact={resize}
      keyboard={view.keyboard}
      toolbar={<Toolbar {...tools} onExport={() => exportNow(true)} />}
    >
      <Body {...{ capture, showSide, show, view, mode, compact }} add={() => open("add")} />
      {view.editingPlot !== null && <PlotEditor view={view} />}
      {view.panel === "records" ? (
        <TriggerPanel {...{ capture, view }} />
      ) : view.panel ? (
        <Find {...{ capture, view }} />
      ) : (
        <Analysis view={view} />
      )}
      <Status capture={capture}>{!!capture.channels.length && <PlotTools {...tools} />}</Status>
      {(protecting || exporting) && (
        <ExportDialog
          {...{ view, capture }}
          kind={protecting || exporting === "mtrace" ? "mtrace" : "csv"}
          protect={protecting || !!prompt}
          close={(saved) => {
            exportNow(false);
            if (protecting) {
              saveProtectedTraces(saved);
              return;
            }
            if (prompt) {
              confirm(null);
              if (saved) {
                execute(prompt.action);
                if (prompt.action === "clear" && prompt.resume) capture.play();
              } else if (prompt.resume) capture.play();
            }
          }}
        />
      )}
      {dialog === "add" && (
        <Picker
          capture={capture}
          close={() => {
            open(null);
            if (compact) show(false);
          }}
        />
      )}
      {dialog === "columns" && <Columns view={view} close={() => open(null)} />}
      {dialog === "settings" && <Preferences capture={capture} close={() => open(null)} />}
      {prompt && !exporting && <Unsaved {...{ prompt, confirm, capture, execute, exportNow }} />}
    </Window>
  );
}

function Body({
  capture,
  showSide,
  show,
  view,
  mode,
  compact,
  add,
}: {
  capture: Capture;
  showSide: boolean;
  show: (v: boolean) => void;
  view: View;
  mode: Mode;

  compact: boolean;
  add: () => void;
}) {
  const { t } = useTranslation();
  const { channels } = capture;
  const { split, width } = view.profile;
  const divide = (split: number) => view.patch({ split });
  const widen = (width: number) => view.patch({ width });
  const cursor = view.preview ?? view.selected;
  const current = cursor === null ? view.rows.at(-1) : view.rows[cursor - (view.rows[0]?.no ?? 0)];
  return (
    <div className="ts-body">
      {showSide && (
        <>
          {compact && (
            <button className="ts-backdrop" aria-label={t("trace.close")} onClick={() => show(false)} />
          )}
          <div
            className="ts-aside"
            data-compact={compact}
            style={{ width: compact ? "min(310px,85%)" : width + "%" }}
          >
            <Sidebar view={view} hide={() => show(false)} capture={capture} row={current} add={add} />
          </div>
          {!compact && <Grip value={width} change={(n) => widen(Math.min(n, 46))} vertical />}
        </>
      )}
      <div className="ts-main">
        <div className="ts-content">
          {!channels.length ? (
            <div className="ts-empty">
              <LineChartOutlined />
              <strong>{t("trace.empty")}</strong>
              <span>{t("trace.emptyHint")}</span>
              <button className="ts-primary" aria-label={t("trace.add")} onClick={add}>
                <PlusOutlined />
                {t("trace.add")}
              </button>
            </div>
          ) : !view.channels.length ? (
            <div className="ts-empty">
              {t("trace.hidden")}
              <button onClick={() => capture.update(channels.map((c) => ({ ...c, visible: true })))}>
                {t("trace.all")}
              </button>
            </div>
          ) : (
            <>
              {mode !== "data" && (
                <div className="ts-chart" style={{ flex: mode === "wave" ? 1 : "0 0 " + split + "%" }}>
                  <Plots view={view} />
                </div>
              )}
              {mode === "split" && <Grip value={split} change={divide} />}
              {mode !== "wave" && <Readings view={view} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function useRecordingView(capture: Capture, view: View) {
  useEffect(() => {
    capture.recorder.setMarks({
      clock: view.clock,
      a: view.a,
      b: view.b,
      range: view.frozen ? view.range : null,
    });
  }, [capture, view]);
}

function useUnloadGuard(capture: Capture) {
  useEffect(() => {
    function guard(event: BeforeUnloadEvent) {
      if (capture.dirty) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [capture]);
}
