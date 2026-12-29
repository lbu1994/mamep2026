import {
  createContext,
  forwardRef,
  lazy,
  Suspense,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type InputHTMLAttributes,
} from "react";
import Input, { type InputRef } from "antd/es/input";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import {
  formatTimestampWords,
  parseTimestampWords,
} from "@mamep2026/data-conversion";

dayjs.extend(utc);

const DatePicker = lazy(async () => {
  const { default: Picker } = await import("antd/es/date-picker");
  return { default: Picker<dayjs.Dayjs, false> };
});
const TimestampDraftContext = createContext("");

// A parsed DatePicker value cannot represent invalid or incomplete text.
// Its public input slot keeps that text visible until the table validates it.
const TimestampPickerInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function TimestampPickerInput(props, ref) {
  const draft = useContext(TimestampDraftContext);
  return <input {...props} ref={ref} value={draft} />;
});
const TIMESTAMP_PICKER_COMPONENTS = { input: TimestampPickerInput };

interface UnixTimestampInputProps {
  value: string;
  registerCount: number;
  ariaLabel: string;
  error: boolean;
  onChange: (value: string) => void;
  onCommit: (restoreFocus?: boolean) => void;
}

/** Edit UTC calendar values; retain exact decimal text beyond the calendar range. */
export function UnixTimestampInput({
  value,
  registerCount,
  ariaLabel,
  error,
  onChange,
  onCommit,
}: UnixTimestampInputProps): React.ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<InputRef>(null);
  const openRef = useRef(false);
  const focusPicker = useCallback(
    (picker: ComponentRef<typeof DatePicker> | HTMLInputElement | null) => {
      picker?.focus({ preventScroll: true });
    },
    [],
  );
  // Keep the editor stable while typing; the next edit uses the committed representation.
  const [textMode] = useState(
    () =>
      /^\d+$/.test(value) ||
      (value.trim() !== "" && !parseTimestampWords(value, registerCount).ok),
  );
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  if (textMode || (registerCount !== 2 && registerCount !== 4)) {
    return (
      <Input
        ref={inputRef}
        value={value}
        size="small"
        variant="filled"
        aria-label={ariaLabel}
        data-register-cell="data"
        status={error ? "error" : ""}
        onChange={(event) => onChange(event.target.value)}
        onPressEnter={() => onCommit(true)}
        onBlur={() => onCommit(false)}
      />
    );
  }

  const parsed = parseTimestampWords(value, registerCount);
  const formatted = parsed.ok ? formatTimestampWords(parsed.value) : null;
  const date =
    formatted?.ok && formatted.value.endsWith(" UTC")
      ? dayjs.utc(formatted.value.replace(" UTC", "Z").replace(" ", "T"))
      : null;
  const format =
    registerCount === 2 ? "YYYY-MM-DD HH:mm:ss" : "YYYY-MM-DD HH:mm:ss.SSS";
  return (
    <TimestampDraftContext.Provider value={value.replace(/ UTC$/, "")}>
      <div
        ref={containerRef}
        onInputCapture={(event) => {
          if (event.target instanceof HTMLInputElement)
            onChange(event.target.value);
        }}
        onKeyDownCapture={(event) => {
          if (
            event.key === "Enter" &&
            event.target instanceof HTMLInputElement
          ) {
            event.preventDefault();
            event.stopPropagation();
            onChange(event.target.value);
            onCommit(true);
          }
        }}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (event.currentTarget.contains(next)) return;
          // 日历渲染在浮层中。焦点移到日历或暂时丢失时交给浮层关闭事件处理。
          // 移到外部按钮时，该按钮可能立即卸载工作区，需要在点击前提交。
          if (openRef.current && (!next || next.closest(".register-timestamp-popup"))) return;
          onCommit(false);
        }}
      >
        <Suspense
          fallback={
            <input
              ref={focusPicker}
              aria-label={ariaLabel}
              aria-invalid={error}
              data-register-cell="data"
              value={value.replace(/ UTC$/, "")}
              onChange={(event) => onChange(event.target.value)}
            />
          }
        >
          <DatePicker
            components={TIMESTAMP_PICKER_COMPONENTS}
            classNames={{ popup: { root: "register-timestamp-popup" } }}
            ref={focusPicker}
            value={date}
            format={format}
            showTime={{
              format: registerCount === 2 ? "HH:mm:ss" : "HH:mm:ss.SSS",
              millisecondStep: 1,
            }}
            minDate={dayjs.utc("1970-01-01T00:00:00Z")}
            maxDate={dayjs.utc(
              registerCount === 2
                ? "2106-02-07T06:28:15Z"
                : "9999-12-31T23:59:59.999Z",
            )}
            showNow={false}
            needConfirm
            preserveInvalidOnBlur
            allowClear={false}
            size="small"
            variant="filled"
            prefix="UTC"
            style={{ width: "100%" }}
            aria-label={ariaLabel}
            data-register-cell="data"
            status={error ? "error" : ""}
            onCalendarChange={(nextDate) => {
              if (nextDate !== null && !Array.isArray(nextDate)) {
                onChange(`${nextDate.format(format)} UTC`);
              }
            }}
            onChange={(nextDate) => {
              if (nextDate === null) return;
              // Use displayed calendar fields as UTC, including dates selected from an empty picker.
              onChange(`${nextDate.format(format)} UTC`);
              onCommit(false);
            }}
            onOpenChange={(open) => {
              openRef.current = open;
              if (!open) queueMicrotask(() => onCommit(false));
            }}
          />
        </Suspense>
      </div>
    </TimestampDraftContext.Provider>
  );
}
