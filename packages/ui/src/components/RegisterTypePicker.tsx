import { lazy, Suspense, useState } from "react";
import { CheckOutlined, DownOutlined } from "@ant-design/icons";
import type { DataType } from "@mamep2026/domain";
import {
  combineRadixScale,
  dataTypeLabelKey,
  dataTypeToRadix,
  dataTypeToScale,
  isScaleApplicableToType,
  SCALE_OPTIONS,
} from "../type-split";

const Cascader = lazy(() => import("antd/es/cascader"));

export interface RegisterTypeOption {
  value: string;
  label: string;
  dataType?: DataType;
  disabled?: boolean;
  title?: string;
}

export function registerTypeCaption(label: string, dataType: DataType): string {
  return isScaleApplicableToType(dataType)
    ? `${label} ×${dataTypeToScale(dataType)}`
    : label;
}

export function RegisterTypePicker({
  options,
  dataType,
  label,
  scaleLabel,
  invalid,
  onChange,
}: {
  options: RegisterTypeOption[];
  dataType: DataType;
  label: string;
  scaleLabel: string;
  invalid?: boolean;
  onChange: (dataType: DataType) => void;
}) {
  const [activated, setActivated] = useState(false);
  const value =
    dataTypeLabelKey(dataType) === null ? dataType : dataTypeToRadix(dataType);
  const caption = registerTypeCaption(
    options.find((o) => o.value === value)?.label ?? dataType,
    dataType,
  );
  // 冷行只创建按钮；首次展开时才加载级联选择器和倍率列表。
  const trigger = (
    <button
      type="button"
      role="combobox"
      aria-expanded={false}
      aria-haspopup="menu"
      aria-label={label}
      aria-invalid={invalid}
      data-register-cell="type"
      className="register-type-trigger"
      title={caption}
      onClick={() => setActivated(true)}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          setActivated(true);
        }
      }}
    >
      <span>{caption}</span>
      <DownOutlined aria-hidden />
    </button>
  );
  if (!activated) return trigger;

  const scaled = isScaleApplicableToType(dataType);
  const scale = dataTypeToScale(dataType);
  const choices = options.map((option) => {
    const radix = option.value;
    const current = radix === value;
    const item = {
      ...option,
      "aria-disabled": option.disabled || undefined,
      "data-current": current || undefined,
    };
    if (radix !== "unsigned" && radix !== "signed") {
      return { ...item, dataType: option.dataType ?? radix };
    }
    return {
      ...item,
      children: SCALE_OPTIONS.map((factor) => ({
        value: factor,
        label: `×${factor}`,
        "aria-label": `${scaleLabel} ×${factor}`,
        "data-current": (current && factor === scale) || undefined,
        dataType: combineRadixScale(radix, factor),
      })),
    };
  });
  return (
    <Suspense fallback={trigger}>
      <Cascader
        autoFocus
        defaultOpen
        size="small"
        variant="borderless"
        allowClear={false}
        showSearch={false}
        aria-label={label}
        data-register-cell="type"
        {...(invalid ? { status: "error" as const } : {})}
        className="register-type-select"
        classNames={{ popup: { root: "register-type-menu" } }}
        expandTrigger="click"
        value={scaled ? [value, scale] : [value]}
        displayRender={() => caption}
        options={choices}
        optionRender={(option) => (
          <span className="register-type-option">
            <span>{option.label}</span>
            {option["data-current"] && <CheckOutlined aria-hidden />}
          </span>
        )}
        onChange={(_path, selected) => {
          const leaf = selected.at(-1);
          if (typeof leaf?.dataType === "string") onChange(leaf.dataType);
        }}
      />
    </Suspense>
  );
}
