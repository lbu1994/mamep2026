import { useId, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import InputNumber from "antd/es/input-number";
import Typography from "antd/es/typography";

/** 表单字段容器：连接设置在懒加载 chunk 内使用原生布局，避免把 antd Form/校验器带入共享包。 */
export function ConnectionField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}): React.ReactNode {
  return (
    <div className="ant-form-item settings-field connection-settings__field">
      <div>
        {label}
        {hint && <small className="connection-settings__hint">{hint}</small>}
      </div>
      <div className="connection-settings__control">{children}</div>
    </div>
  );
}

export function ConnectionNumber({
  invalid,
  ...input
}: ComponentProps<typeof InputNumber<number>> & {
  invalid: boolean;
}): ReactNode {
  const { t } = useTranslation();
  const errorId = useId();
  return (
    <>
      <InputNumber
        {...input}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        status={invalid ? "error" : ""}
      />
      {invalid && (
        <Typography.Text type="danger" id={errorId} role="alert">
          {t("connection.integerRange", { min: input.min, max: input.max })}
        </Typography.Text>
      )}
    </>
  );
}
