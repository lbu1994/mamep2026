import { ClockCircleOutlined, DownOutlined, SettingOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import type { Capture } from "../capture";
import { Disclosure } from "./Disclosure";

const presets = [1, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 30000, 60000];
const steps = new Map([
  ["ArrowUp", -3],
  ["ArrowDown", 3],
  ["ArrowLeft", -1],
  ["ArrowRight", 1],
]);

function Presets({ capture }: { capture: Capture }) {
  const { t } = useTranslation();
  const current = capture.config.interval;
  const focusIndex = Math.max(0, presets.indexOf(current));
  return (
    <div className="ts-presets" role="group" aria-label={t("trace.presets")}>
      <strong>
        {t("trace.interval")}
        <span>{current} ms</span>
      </strong>
      {presets.map((interval, index) => (
        <button
          key={interval}
          autoFocus={index === focusIndex}
          aria-pressed={interval === current}
          onKeyDown={(e) => {
            const step = steps.get(e.key);
            if (!step) return;
            e.preventDefault();
            e.currentTarget.parentElement?.querySelectorAll("button")[index + step]?.focus();
          }}
          onClick={() => capture.configure({ ...capture.config, interval })}
        >
          {interval < 1000 ? interval + " ms" : interval / 1000 + " s"}
        </button>
      ))}
    </div>
  );
}

export function SamplingPeriod({ capture, settings }: { capture: Capture; settings: () => void }) {
  const { t } = useTranslation();
  const { config, history } = capture;
  const locked = capture.trigger.locked;
  const disabled = locked || (!!history.length && config.unit === "seconds");
  return (
    <div className="ts-period">
      <label className="ts-interval" title={t("trace.interval")}>
        <ClockCircleOutlined />
        <input
          key={config.interval}
          aria-label={t("trace.interval")}
          type="number"
          min={1}
          max={60000}
          disabled={disabled}
          defaultValue={config.interval}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.stopPropagation();
              e.currentTarget.value = String(config.interval);
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            const interval = e.currentTarget.valueAsNumber;
            if (interval === config.interval || !capture.configure({ ...config, interval }))
              e.currentTarget.value = String(config.interval);
          }}
        />
        ms
      </label>
      <Disclosure
        key={disabled ? "locked" : "editable"}
        kind="presets"
        label={t("trace.presets")}
        disabled={disabled}
        trigger={<DownOutlined />}
      >
        <Presets capture={capture} />
      </Disclosure>
      <button
        className="ts-settings"
        disabled={locked}
        title={t("trace.settings")}
        aria-label={t("trace.settings")}
        onClick={settings}
      >
        <SettingOutlined />
      </button>
    </div>
  );
}
