import ConfigProvider from "antd/es/config-provider";
import Input from "antd/es/input";
import Switch from "antd/es/switch";
import Typography from "antd/es/typography";
import { Controller } from "react-hook-form";
import { ConnectionField, ConnectionNumber } from "./ConnectionFields";
import type { useConnectionForm } from "./useConnectionForm";

export function TcpOptions({ model }: { model: ReturnType<typeof useConnectionForm> }) {
  const { supportsTcp, protocol, control } = model.connectionProfileModel;
  const { t, hostErrorId } = model.connectionStateModel;
  return (
    <ConfigProvider componentDisabled={!supportsTcp || protocol !== "tcp"}>
      <section aria-label={t("connection.protocolTcp")}>
        <h3>{t("connection.target")}</h3>
        <div className="settings-fields">
          <Controller
            name="host"
            control={control}
            render={({ field, fieldState }) => (
              <ConnectionField label={t("connection.host")}>
                <Input
                  aria-label={t("connection.host")}
                  ref={field.ref}
                  aria-invalid={fieldState.invalid}
                  aria-describedby={fieldState.invalid ? hostErrorId : undefined}
                  status={fieldState.invalid ? "error" : ""}
                  placeholder="192.168.1.10"
                  value={field.value}
                  onChange={(e) => field.onChange(e.target.value)}
                />
                {fieldState.invalid && (
                  <Typography.Text id={hostErrorId} role="alert" type="danger">
                    {t("errors.tcpHostInvalid")}
                  </Typography.Text>
                )}
              </ConnectionField>
            )}
          />
          <Controller
            name="port"
            control={control}
            render={({ field, fieldState }) => (
              <ConnectionField label={t("connection.portTcp")}>
                <ConnectionNumber
                  invalid={fieldState.invalid}
                  ref={field.ref}
                  onBlur={field.onBlur}
                  aria-label={t("connection.portTcp")}
                  min={1}
                  max={65535}
                  value={field.value}
                  onChange={(v) => field.onChange(v ?? 502)}
                />
              </ConnectionField>
            )}
          />
          <Controller
            name="unitId"
            control={control}
            render={({ field, fieldState }) => (
              <ConnectionField label={t("connection.unitId")} hint={t("connection.unitIdHint")}>
                <ConnectionNumber
                  invalid={fieldState.invalid}
                  ref={field.ref}
                  onBlur={field.onBlur}
                  aria-label={t("connection.unitId")}
                  min={0}
                  max={255}
                  value={field.value}
                  onChange={(v) => field.onChange(v ?? 0)}
                />
              </ConnectionField>
            )}
          />
        </div>
        <h3>{t("connection.groupOption")}</h3>
        <div className="settings-fields">
          <Controller
            name="tcpTimeout"
            control={control}
            render={({ field, fieldState }) => (
              <ConnectionField label={t("connection.timeout")}>
                <ConnectionNumber
                  invalid={fieldState.invalid}
                  ref={field.ref}
                  onBlur={field.onBlur}
                  aria-label={t("connection.timeout")}
                  min={50}
                  max={60000}
                  value={field.value}
                  onChange={(v) => field.onChange(v ?? 50)}
                />
              </ConnectionField>
            )}
          />
          <Controller
            name="retry"
            control={control}
            render={({ field, fieldState }) => (
              <ConnectionField label={t("connection.retry")}>
                <ConnectionNumber
                  invalid={fieldState.invalid}
                  ref={field.ref}
                  onBlur={field.onBlur}
                  aria-label={t("connection.retry")}
                  min={0}
                  max={10}
                  value={field.value}
                  onChange={(v) => field.onChange(v ?? 1)}
                />
              </ConnectionField>
            )}
          />
          <Controller
            name="autoReconnect"
            control={control}
            render={({ field }) => (
              <ConnectionField
                label={t("connection.autoReconnect")}
                hint={t("connection.autoReconnectHint")}
              >
                {/* 自动重连：PRD §8.3 P1（落地，有限次数 + 指数退避）。 */}
                <Switch
                  aria-label={t("connection.autoReconnect")}
                  checked={field.value}
                  onChange={(checked) => field.onChange(checked)}
                />
              </ConnectionField>
            )}
          />
        </div>
      </section>
    </ConfigProvider>
  );
}
