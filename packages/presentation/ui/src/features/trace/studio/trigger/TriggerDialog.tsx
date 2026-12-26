import { useTraceDisk } from "../useTraceDisk";
import { useOverlayClose } from "../../../../shared/overlay/overlay-close";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PlusOutlined, CloseOutlined, ThunderboltOutlined } from "@ant-design/icons";
import Modal from "antd/es/modal";
import { traceOperators, type TraceTrigger, type TraceRule } from "@mamep2026/domain";
import { traceProfiles } from "@mamep2026/workspace";
import { useAppStore } from "../../../../state/app-store";
import type { Capture } from "../capture";
import { editProfile } from "../registry";

type Props = { capture: Capture; close: () => void; show: () => void };
type Edit = (change: Partial<TraceTrigger>) => void;
const operators = [" >", " ≥", " <", " ≤", " =", " ≠"];
function defaultTrigger(c: Capture): TraceTrigger {
  const channel = c.channels.find((v) => v.enabled)?.id ?? "";
  const n = Math.min(50, Math.floor((c.config.limit - 1) / 2));
  return {
    mode: "once",
    logic: "all",
    rules: [{ channel, op: "gt", low: 0, high: 100 }],
    hysteresis: 0,
    holdoff: 0,
    sustain: 1,
    unit: "points",
    range: "points",
    before: n,
    after: n,
  };
}
function Rules({ rule, edit, capture }: { rule: TraceTrigger; edit: Edit; capture: Capture }) {
  const { t } = useTranslation();
  const rules = rule.rules;
  function update(index: number, change: Partial<TraceRule>) {
    edit({ rules: rules.map((r, i) => (i === index ? { ...r, ...change } : r)) });
  }
  return (
    <section>
      <header>
        <strong>{t("trace.trCondition")}</strong>
        {rules.length > 1 && (
          <div className="tt-options">
            {(["all", "any"] as const).map((logic) => (
              <button
                type="button"
                key={logic}
                aria-pressed={rule.logic === logic}
                onClick={() => edit({ logic })}
              >
                {t(logic === "all" ? "trace.trAll" : "trace.trAny")}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          disabled={rules.length >= 8}
          onClick={() =>
            edit({
              rules: [
                ...rules,
                {
                  op: "gt",
                  low: 0,
                  high: 100,
                  channel:
                    capture.channels.filter((c) => c.enabled)[rules.length]?.id ?? rules[0]?.channel ?? "",
                },
              ],
            })
          }
        >
          <PlusOutlined /> {t("trace.trAdd")}
        </button>
      </header>
      {rules.map((r, i) => (
        <div className="tt-condition" key={i}>
          <select
            aria-label={t("trace.trSource")}
            value={r.channel}
            onChange={(e) => update(i, { channel: e.target.value })}
          >
            {!capture.channels.some((c) => c.enabled && c.id === r.channel) && (
              <option value={r.channel} disabled>
                {t("trace.trNoChannel")}
              </option>
            )}
            {capture.channels
              .filter((c) => c.enabled)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          <select
            aria-label={t("trace.hitCond")}
            value={r.op}
            onChange={(e) => update(i, { op: traceOperators.find((k) => k === e.target.value) ?? "gt" })}
          >
            {traceOperators.map((op, i) => (
              <option key={op} value={op}>
                {operators[i] ?? t("trace.hit" + op[0]?.toUpperCase() + op.slice(1))}
              </option>
            ))}
          </select>
          {r.op !== "missing" && (
            <input
              type="number"
              step="any"
              value={Number.isFinite(r.low) ? r.low : ""}
              aria-label={t("trace.trThreshold")}
              onChange={(e) => update(i, { low: e.target.valueAsNumber })}
            />
          )}
          {["inside", "outside", "enter", "exit"].includes(r.op) && (
            <input
              type="number"
              step="any"
              value={Number.isFinite(r.high) ? r.high : ""}
              aria-label={t("trace.hitMax")}
              onChange={(e) => update(i, { high: e.target.valueAsNumber })}
            />
          )}
          {rules.length > 1 && (
            <button
              type="button"
              aria-label={t("trace.trRemove")}
              onClick={() => edit({ rules: rules.filter((_, k) => i !== k) })}
            >
              <CloseOutlined />
            </button>
          )}
        </div>
      ))}
      <div className="tt-fields">
        <label>
          {t("trace.hitMin")}
          <input
            type="number"
            min={1}
            value={rule.sustain || ""}
            onChange={(e) => edit({ sustain: Number(e.target.value) })}
          />
          <select
            aria-label={t("trace.hitMin")}
            value={rule.unit}
            onChange={(e) => edit({ unit: e.target.value === "ms" ? "ms" : "points" })}
          >
            <option value="points">{t("trace.points")}</option>
            <option>ms</option>
          </select>
        </label>
        <label>
          {t("trace.trHysteresis")}
          <input
            type="number"
            min={0}
            step="any"
            value={rule.hysteresis}
            onChange={(e) => edit({ hysteresis: Number(e.target.value) })}
          />
        </label>
        <label>
          {t("trace.trInterval")}
          <input
            type="number"
            min={0}
            value={rule.holdoff}
            onChange={(e) => edit({ holdoff: Number(e.target.value) })}
          />{" "}
          ms
        </label>
      </div>
    </section>
  );
}
function RangeCard({ rule, edit, capture }: { rule: TraceTrigger; edit: Edit; capture: Capture }) {
  const { t } = useTranslation();
  const plan = capture.trigger.estimate(rule);
  const ratio = rule.range === "percent";
  const unit = ratio ? "%" : plan.timed ? "ms" : t("trace.points");
  const left = Math.round((100 * plan.left) / Math.max(1, plan.count - 1));
  return (
    <section>
      <header>
        <strong>{t("trace.trRange")}</strong>
        <div className="tt-options">
          {(["points", "ms", "percent"] as const).map((range, i) => (
            <button
              type="button"
              key={range}
              aria-pressed={rule.range === range}
              onClick={() =>
                edit({
                  range,
                  before:
                    range === "percent" ? 30 : plan.left * (range === "ms" ? capture.config.interval : 1),
                  after:
                    range === "percent" ? 70 : plan.right * (range === "ms" ? capture.config.interval : 1),
                })
              }
            >
              {t("trace." + ["points", "trTime", "trRatio"][i])}
            </button>
          ))}
        </div>
      </header>
      <div className="tt-fields">
        {(["before", "after"] as const).map((key) => (
          <label key={key}>
            {t(key === "before" ? "trace.trBefore" : "trace.trAfter")}
            <input
              type="number"
              min={0}
              max={ratio ? 100 : 86400000}
              value={rule[key]}
              onChange={(e) => {
                const amount = Number(e.target.value);
                edit(
                  ratio
                    ? {
                        before: key === "before" ? amount : 100 - amount,
                        after: key === "after" ? amount : 100 - amount,
                      }
                    : { [key]: amount },
                );
              }}
            />
            {unit}
          </label>
        ))}
        <strong>
          {t("trace.trPlan")} {plan.count.toLocaleString()} {t("trace.points")} ·{" "}
          {(plan.bytes / 1048576).toFixed(2)} MB
        </strong>
      </div>
      <div className="tt-scale">
        <span>{left}%</span>
        <div>
          <i style={{ width: Math.max(0, Math.min(100, left)) + "%" }} />
          <b style={{ left: Math.max(2, Math.min(98, left)) + "%" }}>A</b>
        </div>
        <span>{100 - left}%</span>
      </div>
      <p>{t(plan.extended ? "trace.trExtend" : "trace.trHint")}</p>
    </section>
  );
}
export function TriggerDialog({ capture: c, close, show }: Props) {
  const { t } = useTranslation();
  const host = useAppStore((s) => s.host);
  const [rule, set] = useState(c.profile?.trigger ?? defaultTrigger(c));
  const port = useTraceDisk(host);
  const directory = port || host?.pickTraceFolder;
  const [memory, choose] = useState(false);
  const manual = memory || !directory;
  const trigger = c.trigger;
  useOverlayClose(true, () => {
    if (trigger.opening) trigger.disarm();
    close();
  });
  const valid =
    traceProfiles.safeParse([{ ...c.profile, trigger: rule }]).success &&
    rule.rules.every((r) => c.channels.some((ch) => ch.id === r.channel && ch.enabled));
  const fits = trigger.estimate(rule).valid;
  const start = !c.active && c.status !== "paused" && c.dirty;
  const blocked =
    !valid ||
    !fits ||
    start ||
    !!c.blocked ||
    trigger.failed ||
    trigger.saving ||
    trigger.opening ||
    c.status === "waiting";
  const edit: Edit = (change) => set({ ...rule, ...change });
  const change = { capture: c, rule, edit };
  function accept() {
    if (trigger.locked) {
      trigger.disarm();
      close();
      return;
    }
    if (blocked) return;
    if (!c.active) c.play();
    if (c.active)
      void trigger.arm(rule, manual).then((ok) => {
        if (ok) {
          show();
          close();
        }
      });
  }
  const issue = !c.channels.length
    ? "trNeed"
    : !valid
      ? "trInvalid"
      : !fits
        ? "trCapacity"
        : trigger.failed
          ? "trPending"
          : start
            ? "trNew"
            : c.blocked ||
              (trigger.error === "budget" ? "trCapacity" : trigger.error && "rec_" + trigger.error);
  return (
    <Modal
      open
      width={690}
      rootClassName="ts-modal tt-modal"
      maskClosable={false}
      title={
        <span>
          <ThunderboltOutlined /> {t("trace.triggerTitle")} · {c.profile?.name}
        </span>
      }
      onCancel={() => {
        if (trigger.opening) trigger.disarm();
        close();
      }}
      cancelText={t("connection.cancel")}
      okButtonProps={{ loading: trigger.opening, disabled: !trigger.locked && blocked }}
      okText={t(trigger.locked ? "trace.trDisarm" : c.active ? "trace.trArm" : "trace.trStart")}
      onOk={accept}
      footer={(nodes) => (
        <>
          {!trigger.locked && (
            <button
              className="ant-btn ts-download"
              disabled={!valid || !fits}
              onClick={() => {
                editProfile(c.id, { trigger: rule });
                close();
              }}
            >
              {t("trace.trRuleSave")}
            </button>
          )}
          {nodes}
        </>
      )}
    >
      <fieldset className="tt-cards" disabled={trigger.locked}>
        <section>
          <header>
            <div className="tt-options">
              {(["once", "repeat"] as const).map((mode) => (
                <button
                  type="button"
                  key={mode}
                  aria-pressed={rule.mode === mode}
                  onClick={() => edit({ mode })}
                >
                  {t(mode === "once" ? "trace.trOnce" : "trace.trRepeat")}
                </button>
              ))}
            </div>
            {rule.mode === "repeat" && (
              <label>
                <input
                  type="checkbox"
                  checked={!manual}
                  disabled={!directory}
                  onChange={(e) => choose(!e.target.checked)}
                />
                {t("trace.trAuto")}
              </label>
            )}
          </header>
          <p>
            {t(
              trigger.locked
                ? "trace.trLock"
                : rule.mode === "once"
                  ? "trace.trSinglePlan"
                  : !directory
                    ? "trace.trLimited"
                    : manual
                      ? "trace.trMemory"
                      : !port
                        ? "trace.trFolder"
                        : "trace.recordNotice",
            )}
          </p>
        </section>
        <Rules {...change} />
        <RangeCard {...change} />
        {issue && <strong role="alert">{t("trace." + issue)}</strong>}
      </fieldset>
    </Modal>
  );
}
