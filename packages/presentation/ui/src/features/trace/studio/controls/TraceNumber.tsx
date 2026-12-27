import { useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MinusOutlined, PlusOutlined } from "@ant-design/icons";

interface TraceNumberProps {
  label: string;
  inline?: boolean;
  value: number | string;
  min?: number;
  max?: number;
  step?: number | "any";
  disabled?: boolean;
  onChange: (input: HTMLInputElement) => void;
  children?: ReactNode;
}

export function TraceNumber({
  label,
  inline,
  value,
  min,
  max,
  step,
  disabled,
  onChange,
  children,
}: TraceNumberProps) {
  const { t } = useTranslation();
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);

  function adjust(direction: number) {
    const input = ref.current;
    if (!input || input.matches(":disabled")) return;
    if (step === "any") {
      // Native stepUp rejects "any". Keep fractional input and move by one unit.
      const next = Number(input.value) + direction;
      input.valueAsNumber = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next));
    } else {
      input.stepUp(direction);
    }
    onChange(input);
  }

  const control = (
    <span className="ts-number">
      <input
        ref={ref}
        id={id}
        aria-label={inline ? label : undefined}
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.currentTarget)}
      />
      <span className="ts-stepper">
        {([-1, 1] as const).map((direction) => {
          const decrease = direction < 0;
          const limit = decrease ? min : max;
          const atLimit =
            limit !== undefined &&
            value !== "" &&
            (decrease ? Number(value) <= limit : Number(value) >= limit);
          return (
            <button
              key={direction}
              type="button"
              aria-label={t(decrease ? "trace.decrease" : "trace.increase")}
              aria-description={label}
              aria-controls={id}
              disabled={disabled || atLimit}
              onClick={() => adjust(direction)}
            >
              {decrease ? <MinusOutlined aria-hidden /> : <PlusOutlined aria-hidden />}
            </button>
          );
        })}
      </span>
    </span>
  );

  if (inline) return control;
  return (
    <div className="ts-number-field">
      <label htmlFor={id}>{label}</label>
      {control}
      {children}
    </div>
  );
}
