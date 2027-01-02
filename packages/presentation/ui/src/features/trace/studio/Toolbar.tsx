import { Disclosure } from "./controls/Disclosure";
import { PLOT_LIMIT } from "./plot-layout";
import { useState } from "react";
import { HistoryDialog } from "./history/HistoryDialog";
import { Recording } from "./history/Recording";
import { ExportDialog } from "./ExportDialog";
import { TriggerButton } from "./trigger/TriggerPanel";
import type { View } from "./useView";
import { useTranslation } from "react-i18next";
import {
  PauseOutlined,
  CaretRightOutlined,
  StopOutlined,
  ClearOutlined,
  ClockCircleOutlined,
  LineChartOutlined,
  TableOutlined,
  LayoutOutlined,
  PushpinOutlined,
  ForwardOutlined,
  BarChartOutlined,
  ColumnWidthOutlined,
  RollbackOutlined,
  FolderOpenOutlined,
  SaveOutlined,
  SearchOutlined,
  FileAddOutlined,
  HddOutlined,
  ExportOutlined,
  PlusOutlined,
  ReloadOutlined,
  ControlOutlined,
  DownOutlined,
  MenuUnfoldOutlined,
  MenuFoldOutlined,
  EllipsisOutlined,
} from "@ant-design/icons";
import Dropdown from "antd/es/dropdown";
import type { Capture } from "./capture";
export type Mode = "wave" | "data" | "split";
export type Action =
  "columns" | "play" | "stop" | "clear" | "settings" | "live" | "freeze" | "sidebar" | "close" | "reset";
interface Props {
  capture: Capture;
  view: View;
  action: (key: Action) => void;
  side: boolean;
}
function useMenu({ view, action, capture }: Props) {
  const { t } = useTranslation();

  const items = [
    {
      key: "axis",
      label: t("trace.axis"),
      children: (["elapsed", "timestamp", "no"] as const).map((a) => ({
        key: a,
        disabled:
          capture.archive?.clock === "no"
            ? a !== "no"
            : capture.archive?.clock === "relative" && a === "timestamp",
        label: t("trace." + a),
        onClick: () => view.setAxis(a),
      })),
    },
    {
      key: "format",
      label: t("trace.format"),
      children: (["value", "raw", "both"] as const).map((f) => ({
        key: f,
        label: t("trace." + f),
        onClick: () => view.patch({ format: f }),
      })),
    },
    {
      key: "columns",
      label: t("trace.axisOptions"),
      onClick: () => action("columns"),
    },
  ];
  return items;
}
type ToolbarProps = Props & { onExport: () => void };
export function Toolbar(props: ToolbarProps) {
  const { view, capture, action } = props;
  const { t } = useTranslation();
  const { status, config, history } = capture;
  const running = status === "running" || status === "waiting";
  const primary = running ? "pause" : status === "paused" ? "resume" : "start";
  const [recording, setRecording] = useState(false);
  const rec = capture.recorder;
  const source =
    capture.archive?.refs[0]?.name ?? capture.sheet?.name ?? (capture.archive ? "CSV" : t("trace.missing"));
  const reason = running ? "" : capture.blocked;
  return (
    <>
      <span className="ts-sheet" title={source}>
        {source}
      </span>
      <div className="ts-toolbar">
        {capture.archive ? (
          <strong className="ts-pill">
            #{history.view[0]?.no} – #{history.view.at(-1)?.no}
          </strong>
        ) : (
          <>
            <div className="ts-controls">
              <button
                className="ts-primary"
                title={t("trace." + (reason || primary))}
                aria-label={t("trace." + primary)}
                disabled={!!reason}
                onClick={() => action("play")}
              >
                {running ? <PauseOutlined /> : <CaretRightOutlined />}
                <span className="ts-label">{t("trace." + primary)}</span>
              </button>
              <button
                title={t("trace.stop")}
                aria-label={t("trace.stop")}
                disabled={status === "ready" || status === "stopped"}
                onClick={() => action("stop")}
              >
                <StopOutlined />
                <span className="ts-label">{t("trace.stop")}</span>
              </button>
            </div>
            <div className="ts-period">
              <label className="ts-interval" title={t("trace.interval")}>
                <ClockCircleOutlined />
                <input
                  key={config.interval}
                  aria-label={t("trace.interval")}
                  type="number"
                  min={1}
                  max={60000}
                  list={capture.id}
                  disabled={capture.trigger.locked || (!!history.length && config.unit === "seconds")}
                  defaultValue={config.interval}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = String(config.interval);
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    if (
                      !capture.configure({
                        ...config,
                        interval: e.currentTarget.valueAsNumber,
                      })
                    )
                      e.currentTarget.value = String(config.interval);
                  }}
                />
                ms
                <datalist id={capture.id}>
                  {[1, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 30000, 60000].map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              </label>
              <button
                className="ts-settings"
                disabled={capture.trigger.locked}
                title={t("trace.settings")}
                aria-label={t("trace.settings")}
                onClick={() => action("settings")}
              >
                <DownOutlined />
              </button>
            </div>
          </>
        )}
        <Disclosure kind="more" label={t("trace.more")} trigger={<EllipsisOutlined />}>
          <div className="ts-extra">
            <span className="ts-source-name">
              {capture.profile?.name} · {source}
            </span>
            <TriggerButton capture={capture} view={view} />
            {!capture.archive && (
              <button
                className="ts-record"
                aria-pressed={rec.running}
                aria-label={t("trace.recordTitle")}
                title={t("trace.recordTitle")}
                onClick={() => setRecording(true)}
              >
                <HddOutlined />
                <span>{t("trace.recordTitle")}</span>
              </button>
            )}
          </div>
          <ViewSwitch view={view} />
          <FileMenu {...props} />
        </Disclosure>
        {recording && <Recording capture={capture} view={view} close={() => setRecording(false)} />}
      </div>
    </>
  );
}

function ViewSwitch({ view }: { view: View }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("trace.view")} className="ts-segments">
      {(["wave", "data", "split"] as const).map((m) => (
        <button
          key={m}
          aria-label={t("trace." + m)}
          title={t("trace." + m)}
          aria-pressed={view.profile.mode === m}
          onClick={() => view.patch({ mode: m })}
        >
          {m === "wave" ? <LineChartOutlined /> : m === "data" ? <TableOutlined /> : <LayoutOutlined />}
          <span className="ts-long">{t("trace." + m)}</span>
        </button>
      ))}
    </div>
  );
}

function FileMenu({ view, capture, action, onExport }: ToolbarProps) {
  const { t } = useTranslation();
  const [dialog, open] = useState<"history" | "mtrace" | "mview" | null>(null);
  const close = () => open(null);
  const disabled = !capture.history.length;
  const items = [
    {
      key: "history",
      icon: <FolderOpenOutlined />,
      label: t("trace.archiveOpen"),
      onClick: () => open("history"),
    },
    {
      key: "mtrace",
      icon: <SaveOutlined />,
      label: t("trace.archiveSave") + " (.mtrace)",
      disabled,
      onClick: () => open("mtrace"),
    },
    ...(capture.archive?.refs.length && capture.archive.files.some((f) => /\.mtrace$/i.test(f.name))
      ? [
          {
            key: "mview",
            icon: <FileAddOutlined />,
            label: t("trace.viewSave"),
            onClick: () => open("mview"),
          },
        ]
      : []),
    {
      key: "csv",
      icon: <ExportOutlined />,
      label: t("trace.export"),
      disabled,
      onClick: onExport,
    },
    ...(!capture.archive
      ? [
          {
            key: "clear",
            icon: <ClearOutlined />,
            label: t("trace.clear"),
            danger: true,
            disabled,
            onClick: () => action("clear"),
          },
        ]
      : []),
  ];
  return (
    <>
      <Dropdown trigger={["click"]} menu={{ items }}>
        <button className="ts-file" title={t("trace.files")} aria-label={t("trace.files")}>
          <FolderOpenOutlined />
          <span>{t("trace.files")}</span>
          <DownOutlined />
        </button>
      </Dropdown>
      {dialog === "history" && <HistoryDialog {...{ capture, close }} />}
      {(dialog === "mtrace" || dialog === "mview") && (
        <ExportDialog {...{ view, capture, close }} protect={false} kind={dialog} />
      )}
    </>
  );
}

export function PlotTools(props: Props) {
  const { view, capture, side, action } = props;
  const { mode, format } = view.profile;
  const { t } = useTranslation();
  const { history } = capture;
  const pinned = history.isFrozen;
  const items = useMenu(props);
  return (
    <div className="ts-tools">
      <button
        aria-expanded={side}
        title={t("trace.channels")}
        aria-label={t("trace.channels")}
        onClick={() => action("sidebar")}
      >
        {side ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
      </button>
      {!capture.archive && (
        <button
          className="ts-pin"
          aria-pressed={pinned}
          title={t(pinned ? "trace.live" : "trace.freeze")}
          aria-label={t(pinned ? "trace.live" : "trace.freeze")}
          disabled={!history.length}
          onClick={() => action(pinned ? "live" : "freeze")}
        >
          {pinned ? <ForwardOutlined /> : <PushpinOutlined />}
          <span className="ts-caption">{t(pinned ? "trace.live" : "trace.freeze")}</span>
        </button>
      )}
      <Disclosure
        kind="analysis"
        label={t("trace.analysisTools")}
        trigger={
          <>
            <BarChartOutlined />
            <span>{t("trace.analysisTools")}</span>
            <DownOutlined />
          </>
        }
      >
        {view.back && (
          <button title={t("trace.back")} aria-label={t("trace.back")} onClick={view.back}>
            <RollbackOutlined />
            <span className="ts-option">{t("trace.back")}</span>
          </button>
        )}
        {(["measure", "stats"] as const).map((key) => (
          <button
            key={key}
            aria-label={t("trace." + key)}
            title={t("trace." + key)}
            aria-pressed={!view.panel && view.profile.analysis === key}
            onClick={() => {
              view.showPanel(null);
              view.patch({
                analysis: !view.panel && view.profile.analysis === key ? null : key,
              });
            }}
          >
            {key === "measure" ? <ColumnWidthOutlined /> : <BarChartOutlined />}
            <span className="ts-caption">{t(key === "measure" ? "trace.cursor" : "trace.shortStats")}</span>
          </button>
        ))}
        <button
          aria-pressed={view.panel === "search" || view.panel === "jump" || capture.search.live}
          aria-label={t("trace.searchTitle")}
          title={t("trace.searchTitle") + " (Ctrl+F)"}
          onClick={() => view.showPanel(view.panel && view.panel !== "records" ? null : "search")}
        >
          <SearchOutlined />
          <span className="ts-caption">
            {t("trace.searchNow")}
            {capture.search.live ? " " + capture.search.total : ""}
          </span>
        </button>

        <span className="ts-divider" />
        {mode !== "data" && (
          <button
            className="ts-new-plot"
            disabled={view.plots.length >= PLOT_LIMIT}
            title={t("trace.newPlot")}
            aria-label={t("trace.newPlot")}
            onClick={() => view.editPlot(0)}
          >
            <PlusOutlined />
            <span className="ts-caption">{t("trace.group")}</span>
          </button>
        )}
        <button aria-label={t("trace.reset")} title={t("trace.reset")} onClick={() => action("reset")}>
          <ReloadOutlined />
          <span className="ts-option">{t("trace.reset")}</span>
        </button>
      </Disclosure>
      <Dropdown trigger={["click"]} menu={{ items, selectedKeys: [view.axis, format], selectable: true }}>
        <button title={t("trace.displayMenu")} aria-label={t("trace.displayMenu")}>
          <ControlOutlined />
          <span className="ts-caption">{t("trace.displayMenu")}</span>
          <DownOutlined />
        </button>
      </Dropdown>
    </div>
  );
}
