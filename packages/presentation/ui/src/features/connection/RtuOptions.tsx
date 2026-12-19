import ConfigProvider from "antd/es/config-provider";
import Select from "antd/es/select";
import { Controller } from "react-hook-form";
import { defaultConfig } from "@mamep2026/domain";
import { RTU_TIMEOUT_OPTIONS } from "./connection-settings-model";
import { ConnectionField, ConnectionNumber } from "./ConnectionFields";
import { SerialPortField } from "./SerialPortField";
import { SerialParameters } from "./SerialParameters";
import type { useConnectionForm } from "./useConnectionForm";

export function RtuOptions({ model }: { model: ReturnType<typeof useConnectionForm> }) {
  const { supportsRtu, protocol, serialBlocked, control } = model.connectionProfileModel;
  const { t } = model.connectionStateModel;
  return (
    <ConfigProvider componentDisabled={!supportsRtu || protocol !== "rtu" || serialBlocked}>
      <section aria-label={t("connection.protocolRtu")}>
        <h3>{t("connection.target")}</h3>
        <SerialPortField model={model} />
        <h3>{t("connection.groupCommunication")}</h3>
        <SerialParameters model={model} />
        <h3>{t("connection.groupOption")}</h3>
        <div className="settings-fields">
          <Controller
            name="rtuTimeout"
            control={control}
            render={({ field }) => (
              <ConnectionField label={t("connection.timeout")}>
                <Select
                  aria-label={t("connection.timeout")}
                  title=""
                  showSearch
                  value={field.value}
                  onChange={(v) => field.onChange(v)}
                  optionFilterProp="label"
                  options={RTU_TIMEOUT_OPTIONS.map((v) => ({
                    value: v,
                    label: `${v} ms`,
                    title: "",
                  }))}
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
                  onChange={(v) => field.onChange(v ?? defaultConfig.rtu.retryCount)}
                />
              </ConnectionField>
            )}
          />
        </div>
      </section>
    </ConfigProvider>
  );
}
