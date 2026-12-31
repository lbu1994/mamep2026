import { usePluginContributions } from "../plugin/use-contributions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Button from "antd/es/button";
import Checkbox from "antd/es/checkbox";
import Modal from "antd/es/modal";
import Popconfirm from "antd/es/popconfirm";
import {
  defaultRule,
  isExampleSignal,
  signalPeriodMs,
  settingsSchema,
  maxRules,
  signals,
  tables,
  faults,
  type Rule,
  type SimulationControls,
} from "@mamep2026/simulation";
import { useAppStore } from "../../state/app-store";

function newRule(rules: Rule[]) {
  let address = 0;
  const ranges = rules
    .filter((rule) => rule.slave === 1 && rule.table === "holding-register")
    .sort((a, b) => a.start - b.start);
  for (const range of ranges) {
    if (range.start > address) break;
    address = Math.max(address, range.end + 1);
  }
  return defaultRule("holding-register", address <= 65535 ? address : 0);
}

function NumberField({
  name,
  value,
  change,
}: {
  name: string;
  value: number;
  change: (n: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <label>
      {t("simulation." + name)}
      <input
        type="number"
        step={["speed", "timeout", "exception"].includes(name) ? "any" : 1}
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

function RuleEditor({
  rule,
  change,
  remove,
  generators,
}: {
  rule: Rule;
  change: (rule: Rule) => void;
  remove: () => void;
  generators: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const title = (key: string) => t("simulation." + key);
  const preset = isExampleSignal(rule);
  const source =
    generators.find((g) => g.id === rule.source)?.name ??
    (rule.source.includes(":")
      ? title("unavailable") + " · " + rule.source
      : title(rule.source));
  const pick = (
    key: "table" | "source" | "fault",
    options: readonly string[],
  ) => (
    <label>
      {title(key)}
      <select
        value={rule[key]}
        onChange={(e) => {
          const value = e.target.value;
          const next = { ...rule, [key]: value };
          if (
            key === "table" &&
            (value === "coil" || value === "discrete-input")
          ) {
            next.min = Math.min(1, next.min);
            next.max = Math.min(1, next.max);
          }
          if (key === "source" && value === "fixed") next.max = next.min;
          change(next);
        }}
      >
        {options.map((value) => (
          <option key={value} value={value}>
            {title(value === "timeout" ? "noReply" : value)}
          </option>
        ))}
        {key === "source" &&
          generators.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} · {g.id}
            </option>
          ))}
        {key === "source" &&
          rule.source.includes(":") &&
          !generators.some((g) => g.id === rule.source) && (
            <option value={rule.source}>{source}</option>
          )}
      </select>
    </label>
  );
  const field = (
    key: "slave" | "start" | "end" | "min" | "max" | "period" | "offset",
  ) => (
    <NumberField
      name={key}
      value={rule[key]}
      change={(value) =>
        change({
          ...rule,
          [key]: value,
          ...(key === "min" && rule.source === "fixed" ? { max: value } : {}),
          ...(key === "start" && rule.start === rule.end ? { end: value } : {}),
        })
      }
    />
  );
  return (
    <details className="simulation-card">
      <summary>
        {rule.slave} · {title(rule.table)} · {rule.start}–{rule.end} · {source}{" "}
        · {title(rule.fault === "timeout" ? "noReply" : rule.fault)}
        {preset && " · " + title("readOnly")}
      </summary>
      <div className="simulation-grid">
        {field("slave")}
        {pick("table", tables)}
        {field("start")}
        {field("end")}
        {pick("source", signals)}
        {pick("fault", faults)}
        {!rule.source.includes(":") && (
          <>
            {field("min")}
            {rule.source !== "fixed" && (
              <>
                {field("max")}
                {preset ? (
                  <label>
                    {title("period")}
                    <input type="number" disabled value={signalPeriodMs} />
                  </label>
                ) : (
                  field("period")
                )}
                {field("offset")}
              </>
            )}
          </>
        )}
      </div>
      <Button danger shape="round" onClick={remove}>
        {title("remove")}
      </Button>
    </details>
  );
}

export default function SimulationSettings({
  controls,
}: {
  controls: SimulationControls;
}) {
  const open = useAppStore((s) => s.connectionModalOpen);
  return open ? <SimulationDialog controls={controls} /> : null;
}

function SimulationDialog({ controls }: { controls: SimulationControls }) {
  const { t } = useTranslation();
  const host = useAppStore((s) => s.host);
  const language = useAppStore((s) => s.workspace.preferences.language);
  const sources = usePluginContributions<{
    id: string;
    title: { "en-US": string; "zh-CN"?: string };
  }>(host, "simulationGenerators");
  const close = () => useAppStore.getState().setConnectionModalOpen(false);
  const [config, setConfig] = useState(() => controls.settings());
  const [restore, setRestore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const apply = async (reset = false) => {
    if (!reset && !settingsSchema.safeParse(config).success) {
      setError("simulation.invalid");
      return;
    }
    setBusy(true);
    try {
      if (reset) await controls.reset();
      else await controls.configure(config, restore);
      close();
    } catch {
      setError("simulation.saveError");
    } finally {
      setBusy(false);
    }
  };
  const generators = sources.map(({ pluginId, payload }) => ({
    id: pluginId + ":" + payload.id,
    name: payload.title[language] ?? payload.title["en-US"],
  }));
  return (
    <Modal
      title={t("simulation.options")}
      centered
      width={640}
      open
      onCancel={close}
      okText={t("simulation.apply")}
      cancelText={t("simulation.cancel")}
      confirmLoading={busy}
      onOk={() => void apply()}
    >
      {error && <p role="alert">{t(error)}</p>}
      <div className="simulation-options">
        <div className="simulation-grid">
          {(["delay", "timeout", "exception", "speed"] as const).map((key) => (
            <NumberField
              key={key}
              name={key}
              value={config[key]}
              change={(v) => setConfig({ ...config, [key]: v })}
            />
          ))}
        </div>
        <Checkbox
          checked={config.paused}
          onChange={(e) => setConfig({ ...config, paused: e.target.checked })}
        >
          {t("simulation.paused")}
        </Checkbox>
        <h3>{t("simulation.rules")}</h3>
        {config.rules.map((rule, index) => (
          <RuleEditor
            key={index}
            generators={generators}
            rule={rule}
            change={(r) =>
              setConfig({
                ...config,
                rules: config.rules.map((prev, i) => (i === index ? r : prev)),
              })
            }
            remove={() =>
              setConfig({
                ...config,
                rules: config.rules.filter((_, i) => i !== index),
              })
            }
          />
        ))}
        <p>
          <Checkbox
            checked={restore}
            onChange={(e) => setRestore(e.target.checked)}
          >
            {t("simulation.restore")}
          </Checkbox>
        </p>
        <div className="simulation-actions">
          <Button
            shape="round"
            disabled={config.rules.length >= maxRules}
            onClick={() =>
              setConfig({
                ...config,
                rules: [...config.rules, newRule(config.rules)],
              })
            }
          >
            {t("simulation.add")}
          </Button>
          <Popconfirm
            title={t("simulation.confirm")}
            okText={t("simulation.reset")}
            cancelText={t("simulation.cancel")}
            cancelButtonProps={{ autoFocus: true }}
            onConfirm={() => apply(true)}
          >
            <Button shape="round" danger disabled={busy}>
              {t("simulation.reset")}
            </Button>
          </Popconfirm>
        </div>
      </div>
    </Modal>
  );
}
