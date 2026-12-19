import { lazy, Suspense, useContext, useRef, useState } from "react";
import type { DefaultOptionType } from "antd/es/cascader";
import { CheckOutlined, DownOutlined } from "@ant-design/icons";
import type { DataType } from "@mamep2026/domain";
import {
  combineRadixScale,
  dataTypeLabelKey,
  dataTypeToRadix,
  dataTypeToScale,
  isScaleApplicableToType,
  SCALE_OPTIONS,
  registerTypeCaption,
} from "../editing/type-split";

import { CellClipboardContext } from "../editing/cell-clipboard";
import { AllowedTypeOptionsContext } from "../editing/allowed-type-options";
import { HiddenTypeOptionsContext } from "../editing/hidden-type-options";

const Cascader = lazy(() => import("antd/es/cascader"));

export interface RegisterTypeOption {
  value: string;
  label: string;
  dataType?: DataType;
  disabled?: boolean;
  title?: string;
}

export function RegisterTypePicker({
  options,
  dataType,
  label,
  scaleLabel,
  invalid,
  repairLabel,
  onChange,
}: {
  options: RegisterTypeOption[];
  dataType: DataType;
  label: string;
  scaleLabel: string;
  invalid?: boolean;
  repairLabel?: string | undefined;
  onChange: (dataType: DataType) => void;
}) {
  const wrapper = useRef<HTMLSpanElement>(null);
  const hiddenOptions = useContext(HiddenTypeOptionsContext);
  const allowedOptions = useContext(AllowedTypeOptionsContext);
  const [pickerOpen, setPickerOpen] = useState(true);
  const [triggerWidth, setTriggerWidth] = useState<number | null>(null);
  const value =
    dataTypeLabelKey(dataType) === null ? dataType : dataTypeToRadix(dataType);
  const caption = repairLabel ?? registerTypeCaption(
    options.find((o) => o.value === value)?.label ?? dataType,
    dataType,
  );
  const openClipboard = useContext(CellClipboardContext);
  const onContextMenu = (event: React.MouseEvent) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    setPickerOpen(false);
    openClipboard(event, {
      text: caption,
      canClear: false,
      replace: (text) => {
        const input = text.trim();
        for (const option of options) {
          if (option.disabled) continue;
          const radix = option.value;
          const types =
            radix === "unsigned" || radix === "signed"
              ? SCALE_OPTIONS.map((scale) => combineRadixScale(radix, scale))
              : [option.dataType ?? option.value];
          for (const type of types) {
            if (
              type &&
              (input === type ||
                input === registerTypeCaption(option.label, type))
            ) {
              onChange(type);
              return true;
            }
          }
        }
        return false;
      },
    });
  };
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
      onContextMenu={onContextMenu}
      onClick={(event) => {
        setPickerOpen(true);
        setTriggerWidth(event.currentTarget.getBoundingClientRect().width);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          setPickerOpen(true);
          setTriggerWidth(event.currentTarget.getBoundingClientRect().width);
        }
      }}
    >
      <span>{caption}</span>
      <DownOutlined aria-hidden />
    </button>
  );
  if (triggerWidth === null) return trigger;

  const scaled = isScaleApplicableToType(dataType);
  const scale = dataTypeToScale(dataType);
  const menuOptions = hiddenOptions?.length
    ? options.filter((option) => !hiddenOptions.includes(option.value))
    : options;
  const isAllowed = (type: string | null | undefined): boolean =>
    allowedOptions === undefined ||
    (type !== null && type !== undefined && allowedOptions.includes(type));
  const choices: DefaultOptionType[] = menuOptions.flatMap((option): DefaultOptionType[] => {
    const radix = option.value;
    const current = radix === value;
    const item = {
      ...option,
      "aria-label": option.label,
      "aria-disabled": option.disabled || undefined,
      "data-current": current || undefined,
    };
    if (radix !== "unsigned" && radix !== "signed") {
      const dataType = option.dataType ?? radix;
      return isAllowed(dataType) ? [{ ...item, dataType }] : [];
    }
    const factors = SCALE_OPTIONS.filter((factor) =>
      isAllowed(combineRadixScale(radix, factor)),
    );
    if (factors.length === 0) return [];
    return [{
      ...item,
      children: factors.map((factor) => ({
        value: factor,
        label: `×${factor}`,
        "aria-label": `${scaleLabel} ×${factor}`,
        "data-current": (current && factor === scale) || undefined,
        dataType: combineRadixScale(radix, factor),
      })),
    }];
  });
  return (
    <Suspense fallback={trigger}>
      <span
        ref={wrapper}
        className="register-type-picker"
        onContextMenu={onContextMenu}
      >
        <Cascader
          autoFocus
          open={pickerOpen}
          size="small"
          variant="borderless"
          allowClear={false}
          showSearch={false}
          aria-label={label}
          data-register-cell="type"
          {...(invalid ? { status: "error" as const } : {})}
          className="register-type-select"
          styles={{
            popup: {
              root: {
                "--register-type-width": `${triggerWidth}px`,
              } as React.CSSProperties,
            },
          }}
          onOpenChange={(open) => {
            setPickerOpen(open);
            if (open && wrapper.current) {
              setTriggerWidth(wrapper.current.getBoundingClientRect().width);
            }
          }}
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
      </span>
    </Suspense>
  );
}
