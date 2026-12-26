import { TriggerButton } from "./trigger/TriggerPanel";
import type { View } from "./useView";
import { useTranslation } from "react-i18next";
import {
  PauseOutlined,
  CaretRightOutlined,
  StopOutlined,
  ClearOutlined,
  SettingOutlined,
  ClockCircleOutlined,
  LineChartOutlined,
  TableOutlined,
  LayoutOutlined,
  PushpinOutlined,
  ForwardOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoreOutlined,
} from "@ant-design/icons";
import Dropdown from "antd/es/dropdown";
import type { Capture } from "./capture";
import type { Axis } from "./series";
import type { ValueMode } from "./Readings";

export type Mode = "wave" | "data" | "split";
export type Action =
  "columns" | "play" | "stop" | "clear" | "settings" | "live" | "freeze" | "sidebar" | "close" | "reset";
interface Props {
  capture: Capture;
  mode: Mode;
  toggle: (mode: Mode) => void;
  action: (key: Action) => void;
  side: boolean;
  axis: Axis;
  setAxis: (axis: Axis) => void;
  format: ValueMode;
  setFormat: (format: ValueMode) => void;
}
function useMenu({
  axis,
  setAxis,
  format,
  setFormat,
  action,
  capture,
}: Omit<Props, "mode" | "toggle" | "side">) {
  const { t } = useTranslation();
  const { history } = capture;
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
        label: (axis === a ? "✓  " : "") + t("trace." + a),
        onClick: () => setAxis(a),
      })),
    },
    {
      key: "format",
      label: t("trace.format"),
      children: (["value", "raw", "both"] as const).map((f) => ({
        key: f,
        label: (format === f ? "✓  " : "") + t("trace." + f),
        onClick: () => setFormat(f),
      })),
    },
    { key: "columns", label: t("trace.axisOptions"), onClick: () => action("columns") },
    { key: "reset", label: t("trace.reset"), onClick: () => action("reset") },
    {
      key: "settings",
      disabled: capture.trigger.locked,
      label: t("trace.settings"),
      onClick: () => action("settings"),
    },
    {
      key: "clear",
      label: t("trace.clear"),
      disabled: !history.length,
      onClick: () => action("clear"),
    },
  ];
  return items.filter((item) => !capture.archive || !["settings", "clear"].includes(item.key));
}
export function Toolbar({
  view,
  capture,
  mode,
  toggle,
  action,
  side,
  axis,
  setAxis,
  format,
  setFormat,
}: Props & { view: View }) {
  const { t } = useTranslation();
  const { status, config, history } = capture;
  const running = status === "running" || status === "waiting";
  const primary = running ? "pause" : status === "paused" ? "resume" : "start";
  const pinned = history.isFrozen;
  const items = useMenu({ axis, setAxis, format, setFormat, action, capture });
  addTriggerItems(items, capture, view, t);
  const reason = running ? "" : capture.blocked;
  return (
    <div className="ts-toolbar">
      <button
        title={t("trace.channels")}
        aria-label={t("trace.channels")}
        aria-pressed={side}
        onClick={() => action("sidebar")}
      >
        {side ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
      </button>
      {capture.archive ? (
        <strong className="ts-pill">
          #{history.view[0]?.no} – #{history.view.at(-1)?.no}
        </strong>
      ) : (
        <>
          {" "}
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
            </button>
            <button
              className="ts-wide"
              title={t("trace.clear")}
              aria-label={t("trace.clear")}
              disabled={!history.length}
              onClick={() => action("clear")}
            >
              <ClearOutlined />
            </button>
          </div>
          <button
            className="ts-pill"
            title={t(pinned ? "trace.live" : "trace.freeze")}
            aria-label={t(pinned ? "trace.live" : "trace.freeze")}
            disabled={!history.length}
            onClick={() => action(pinned ? "live" : "freeze")}
          >
            {pinned ? <ForwardOutlined /> : <PushpinOutlined />}
            <span className="ts-label">{t(pinned ? "trace.live" : "trace.freeze")}</span>
          </button>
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
              className="ts-wide"
              disabled={capture.trigger.locked}
              title={t("trace.settings")}
              aria-label={t("trace.settings")}
              onClick={() => action("settings")}
            >
              <SettingOutlined />
            </button>
          </div>
        </>
      )}
      <TriggerButton capture={capture} view={view} />
      <div role="group" aria-label={t("trace.view")} className="ts-segments">
        {(["wave", "data", "split"] as const).map((m) => (
          <button
            key={m}
            aria-label={t("trace." + m)}
            title={t("trace." + m)}
            aria-pressed={mode === m}
            onClick={() => toggle(m)}
          >
            {m === "wave" ? <LineChartOutlined /> : m === "data" ? <TableOutlined /> : <LayoutOutlined />}
            <span className="ts-long">{t("trace." + m)}</span>
          </button>
        ))}
      </div>
      <Dropdown trigger={["click"]} menu={{ items }}>
        <button aria-label={t("trace.more")} title={t("trace.more")}>
          <MoreOutlined />
        </button>
      </Dropdown>
    </div>
  );
}

function addTriggerItems(
  items: ReturnType<typeof useMenu>,
  capture: Capture,
  view: View,
  t: (key: string) => string,
) {
  if (!capture.archive)
    items.push({
      key: "trigger",
      label: t("trace.triggerTitle"),
      onClick: () => view.setTriggerDialog(true),
    });
  if (capture.trigger.locked || capture.trigger.shots.length || view.event)
    items.push({ key: "records", label: t("trace.trRecords"), onClick: () => view.showPanel("records") });
}
