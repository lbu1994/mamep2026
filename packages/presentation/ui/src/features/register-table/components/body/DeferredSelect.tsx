import { lazy, Suspense, useContext } from "react";
import type { BaseOptionType, DefaultOptionType, SelectProps } from "antd/es/select";
import { MobileNativeSelectContext } from "../../shared/table-context";

/** Select 用于单元格类型编辑与工具栏高级配置，首帧后按需加载，避免进入 modulepreload。 */
// React.lazy 的类型擦除泛型值类型；在加载边界恢复所需的 Select 调用签名。
type DeferredSelectComponent = <
  ValueType = string | number,
  OptionType extends BaseOptionType | DefaultOptionType = DefaultOptionType,
>(
  props: SelectProps<ValueType, OptionType>,
) => React.ReactNode;

export const Select = lazy(() => import("antd/es/select")) as unknown as DeferredSelectComponent;

interface NativeSelectOption {
  value: string | number;
  label: React.ReactNode;
  disabled: boolean;
  title?: string;
}

function nativeSelectOptions(value: unknown): NativeSelectOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate): NativeSelectOption[] => {
    if (candidate === null || typeof candidate !== "object") return [];
    const option = candidate as Record<string, unknown>;
    if (Array.isArray(option.options)) {
      return nativeSelectOptions(option.options);
    }
    if (typeof option.value !== "string" && typeof option.value !== "number") {
      return [];
    }
    const label =
      typeof option.label === "string" || typeof option.label === "number"
        ? option.label
        : String(option.value);
    return [
      {
        value: option.value,
        label,
        disabled: option.disabled === true,
        ...(typeof option.title === "string" ? { title: option.title } : {}),
      },
    ];
  });
}

function MobileNativeSelect<
  ValueType extends string | number = string | number,
  OptionType extends BaseOptionType | DefaultOptionType = DefaultOptionType,
>(props: SelectProps<ValueType, OptionType>): React.ReactNode {
  const options = nativeSelectOptions(props.options);
  return (
    <select
      className="register-table__native-select"
      style={props.style}
      value={props.value === undefined ? "" : String(props.value)}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      aria-invalid={props.status === "error" ? true : undefined}
      onChange={(event) => {
        const selected = options.find(
          (option) => String(option.value) === event.currentTarget.value,
        );
        props.onChange?.(selected?.value as ValueType);
      }}
    >
      {props.value !== undefined &&
      !options.some((option) => String(option.value) === String(props.value)) ? (
        <option value={String(props.value)} disabled hidden>
          {String(props.value)}
        </option>
      ) : null}
      {options.map((option) => (
        <option
          key={String(option.value)}
          value={String(option.value)}
          disabled={option.disabled}
          title={option.title}
        >
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function DeferredSelect<
  ValueType extends string | number = string | number,
  OptionType extends BaseOptionType | DefaultOptionType = DefaultOptionType,
>(props: SelectProps<ValueType, OptionType>): React.ReactNode {
  const ariaLabel = props["aria-label"];
  const useNativeSelect = useContext(MobileNativeSelectContext);
  if (useNativeSelect) {
    return <MobileNativeSelect {...props} />;
  }
  return (
    <Suspense
      fallback={
        <span
          className="register-table__deferred-control"
          {...(typeof ariaLabel === "string" ? { "aria-label": ariaLabel } : {})}
        />
      }
    >
      <Select {...props} />
    </Suspense>
  );
}
