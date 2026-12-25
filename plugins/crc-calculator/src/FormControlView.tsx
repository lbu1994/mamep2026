import { useId } from "react";
import Alert from "antd/es/alert";
import Button from "antd/es/button";
import Form from "antd/es/form";
import Input from "antd/es/input";
import Select from "antd/es/select";
import Switch from "antd/es/switch";
import Progress from "antd/es/progress";
import CopyOutlined from "@ant-design/icons/es/icons/CopyOutlined";
import CheckOutlined from "@ant-design/icons/es/icons/CheckOutlined";
import UploadOutlined from "@ant-design/icons/es/icons/UploadOutlined";
import FunctionOutlined from "@ant-design/icons/es/icons/FunctionOutlined";
import CalculatorOutlined from "@ant-design/icons/es/icons/CalculatorOutlined";
import type { ViewDefinition, FormControl } from "./model";
import type { CalculatorState } from "./useCalculator";

type ControlProps = {
  control: FormControl;
  fields: ViewDefinition["fields"];
  session: CalculatorState;
  language: string;
  label: (title: ViewDefinition["title"]) => string;
};

export function FormControlView({
  control,
  fields,
  session,
  language,
  label,
}: ControlProps) {
  const {
    values,
    text,
    file,
    details,
    error,
    progress,
    busy,
    configuring,
    activeAction,
    fileEnabled,
    visible,
    onText,
    onFile,
    onAction,
  } = session;
  if (!visible(control.visibleWhen)) return null;
  switch (control.type) {
    case "fields":
      return (
        <FieldGroup
          control={control}
          fields={fields}
          session={session}
          label={label}
        />
      );
    case "textInput":
      return (
        <div className="plugin-tool__data">
          <Input.TextArea
            aria-label={label(control.title)}
            value={text}
            placeholder={
              values.format === "hex"
                ? "01 03 00 00 00 0A"
                : values.format === "base64"
                  ? "MTIzNDU2Nzg5"
                  : "123456789"
            }
            disabled={busy}
            rows={4}
            spellCheck={false}
            className="plugin-tool__editor plugin-tool__code"
            onChange={(event) => onText(event.target.value, control.tooLarge)}
          />
        </div>
      );
    case "fileInput":
      return (
        <div className="plugin-tool__data">
          <div
            className="plugin-tool__dropzone"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (!busy && event.dataTransfer.files[0])
                onFile(control, event.dataTransfer.files[0]);
            }}
          >
            <UploadOutlined className="plugin-tool__upload-icon" aria-hidden />
            <strong className="plugin-tool__filename">
              {file?.name ?? (control.prompt && label(control.prompt))}
            </strong>
            {file && control.sizeLabel && (
              <span>
                {label(control.sizeLabel).replaceAll(
                  "{{size}}",
                  file.size.toLocaleString(language),
                )}
              </span>
            )}
            <Button
              disabled={busy || !fileEnabled}
              onClick={() => onFile(control)}
            >
              {label(control.title)}
            </Button>
          </div>
        </div>
      );
    case "actions":
      return (
        <div className="plugin-tool__actions">
          {control.buttons.map((button, index) => {
            if (!visible(button.visibleWhen)) return null;
            const running =
              button.action.type === "run" &&
              busy &&
              activeAction === button.action.id;
            const disabled =
              button.action.type === "cancel"
                ? !busy
                : busy || (button.action.type === "run" && configuring);
            return (
              <Button
                key={index}
                aria-label={label(button.title)}
                type={button.style ?? "default"}
                disabled={disabled}
                loading={running}
                icon={
                  button.action.type === "run" && !running ? (
                    <CalculatorOutlined aria-hidden />
                  ) : undefined
                }
                onClick={() => onAction(button.action)}
              >
                {label(button.title)}
              </Button>
            );
          })}
        </div>
      );
    case "details":
      return (
        details && (
          <div className="plugin-tool__details plugin-tool__code">
            <FunctionOutlined aria-hidden />
            <span>{details}</span>
          </div>
        )
      );
    case "error":
      return (
        error && (
          <Alert
            type="error"
            showIcon
            title={typeof error === "string" ? error : label(error)}
            className="plugin-tool__error"
          />
        )
      );
    case "progress":
      return <Progress percent={progress} size="small" />;
    case "output": {
      return <Result control={control} session={session} label={label} />;
    }
  }
}

type TypedControl<T extends FormControl["type"]> = Pick<
  ControlProps,
  "session" | "label"
> & {
  control: Extract<FormControl, { type: T }>;
};

function FieldGroup({
  control,
  fields,
  session,
  label,
}: TypedControl<"fields"> & Pick<ControlProps, "fields">) {
  const prefix = useId();
  const { values, busy, onField } = session;
  const isLocked = (field: ViewDefinition["fields"][number]) =>
    field.enabledWhen !== undefined &&
    values[field.enabledWhen.field] !== field.enabledWhen.equals;
  const renderField = (
    field: ViewDefinition["fields"][number],
    wide = false,
  ) => {
    const disabled = busy || isLocked(field);
    return (
      <Form.Item
        key={field.id}
        className={`plugin-tool__field${wide ? " plugin-tool__field--wide" : ""}${field.type === "boolean" ? " plugin-tool__field--switch" : ""}`}
        label={label(field.title)}
        htmlFor={`${prefix}-${field.id}`}
      >
        {field.type === "select" ? (
          <Select
            id={`${prefix}-${field.id}`}
            aria-label={label(field.title)}
            disabled={disabled}
            showSearch={(field.options?.length ?? 0) > 10}
            optionFilterProp="label"
            value={String(values[field.id] ?? "")}
            options={(field.options ?? []).map((item) => ({
              value: item.value,
              label: label(item.title),
            }))}
            onChange={(value: string) => onField(field.id, value)}
          />
        ) : field.type === "boolean" ? (
          <Switch
            id={`${prefix}-${field.id}`}
            aria-label={label(field.title)}
            disabled={disabled}
            checked={values[field.id] === true}
            onChange={(value) => onField(field.id, value)}
          />
        ) : (
          <Input
            id={`${prefix}-${field.id}`}
            aria-label={label(field.title)}
            disabled={disabled}
            value={String(values[field.id] ?? "")}
            maxLength={4096}
            onChange={(event) => onField(field.id, event.target.value)}
            className="plugin-tool__code"
          />
        )}
      </Form.Item>
    );
  };
  return (
    <div className="plugin-tool__fields">
      {control.items.map((item) => {
        const field = fields.find((candidate) => candidate.id === item.field);
        if (!field || (field.id === "encoding" && isLocked(field))) return null;
        if (field.id === "format")
          return (
            <div
              key={field.id}
              className="plugin-tool__formats"
              role="radiogroup"
              aria-label={label(field.title)}
            >
              {field.options?.map((option) => (
                <label key={option.value}>
                  <input
                    type="radio"
                    name={prefix}
                    value={option.value}
                    aria-label={
                      label(option.title) + " · " + label(field.title)
                    }
                    checked={values[field.id] === option.value}
                    disabled={busy}
                    onChange={() => onField(field.id, option.value)}
                  />
                  <span>{label(option.title)}</span>
                </label>
              ))}
            </div>
          );
        if (!control.readOnlyWhenLocked || !isLocked(field))
          return renderField(field, item.wide);
        const value = values[field.id];
        const option = field.options?.find(
          (candidate) => candidate.value === value,
        );
        const formatted =
          typeof value === "boolean" && control.booleanLabels
            ? label(
                value ? control.booleanLabels.on : control.booleanLabels.off,
              )
            : String(value ?? "");
        return (
          <dl key={field.id} className="plugin-tool__reading">
            <dt>{label(field.title)}</dt>
            <dd>{option ? label(option.title) : formatted}</dd>
          </dl>
        );
      })}
    </div>
  );
}

function Result({ control, session, label }: TypedControl<"output">) {
  const prefix = useId();
  const { outputs, copied, onCopy } = session;
  const value = outputs[control.id];
  const wasCopied =
    value !== undefined && copied?.id === control.id && copied.value === value;
  const copy = control.copy;
  return (
    <div
      className={`plugin-tool__output${control.prominent ? " plugin-tool__output--primary" : ""}`}
    >
      <label htmlFor={prefix}>{label(control.title)}</label>
      <Input.TextArea
        id={prefix}
        readOnly
        autoSize
        rows={1}
        value={value ?? ""}
        placeholder="—"
        variant="borderless"
        className="plugin-tool__result-value plugin-tool__code"
      />
      {control.prominent && outputs.binary && (
        <div className="plugin-tool__bits" aria-hidden="true">
          {Array.from(outputs.binary, (bit, index) => (
            <span key={index} data-bit={bit} />
          ))}
        </div>
      )}
      {copy && (
        <Button
          size="small"
          type="text"
          icon={wasCopied ? <CheckOutlined /> : <CopyOutlined />}
          aria-label={label(
            wasCopied
              ? (copy.copiedAccessibleTitle ?? copy.copied)
              : (copy.accessibleTitle ?? copy.title),
          )}
          disabled={value === undefined}
          onClick={() => value !== undefined && onCopy(control, value)}
        >
          {label(wasCopied ? copy.copied : copy.title)}
        </Button>
      )}
    </div>
  );
}
