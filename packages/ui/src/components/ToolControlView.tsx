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
import type { ToolDefinition, ToolControl } from "@mamep2026/plugin-api/host";
import type { ToolSession } from "./useToolSession";
import { ToolPixelDisplay } from "./ToolPixelDisplay";

export function ToolControlView({
  control,
  fields,
  session,
  language,
  label,
}: {
  control: ToolControl;
  fields: ToolDefinition["fields"];
  session: ToolSession;
  language: string;
  label: (title: ToolDefinition["title"]) => string;
}) {
  const {
    values,
    text,
    file,
    outputs,
    details,
    error,
    progress,
    busy,
    configuring,
    activeAction,
    copied,
    fileEnabled,
    visible,
    onField,
    onText,
    onFile,
    onAction,
    onCopy,
  } = session;
  const prefix = useId();
  const isLocked = (field: ToolDefinition["fields"][number]) =>
    field.enabledWhen !== undefined &&
    values[field.enabledWhen.field] !== field.enabledWhen.equals;
  const renderField = (
    field: ToolDefinition["fields"][number],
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
  if (!visible(control.visibleWhen)) return null;
  switch (control.type) {
    case "pixelDisplay":
      return (
        <ToolPixelDisplay
          width={control.width}
          height={control.height}
          title={label(control.title)}
          frame={session.pixelFrame}
        />
      );
    case "fields":
      return (
        <div className="plugin-tool__fields">
          {control.items.map((item) => {
            const field = fields.find(
              (candidate) => candidate.id === item.field,
            );
            if (!field) return null;
            if (!control.readOnlyWhenLocked || !isLocked(field))
              return renderField(field, item.wide);
            const value = values[field.id];
            const option = field.options?.find(
              (candidate) => candidate.value === value,
            );
            const formatted =
              typeof value === "boolean" && control.booleanLabels
                ? label(
                    value
                      ? control.booleanLabels.on
                      : control.booleanLabels.off,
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
    case "textInput":
      return (
        <div className="plugin-tool__data">
          <Input.TextArea
            aria-label={label(control.title)}
            value={text}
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
            {details}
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
      const value = outputs[control.id];
      const wasCopied =
        value !== undefined &&
        copied?.id === control.id &&
        copied.value === value;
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
  }
}
