import Select from "antd/es/select";
import { Controller } from "react-hook-form";
import { ConnectionField } from "./ConnectionFields";
import type { useConnectionForm } from "./useConnectionForm";

export function SerialParameters({ model }: { model: ReturnType<typeof useConnectionForm> }) {
  const { control, serialSupport } = model.connectionProfileModel;
  const { t } = model.connectionStateModel;
  return (
    <div className="settings-fields">
      <Controller
        name="baudRate"
        control={control}
        render={({ field }) => (
          <ConnectionField label={t("connection.baudRate")}>
            <Select
              aria-label={t("connection.baudRate")}
              title=""
              value={field.value}
              onChange={(v) => field.onChange(v)}
              options={Array.from(new Set([...serialSupport.baudRates, field.value])).map((v) => ({
                value: v,
                label: String(v),
                title: "",
                disabled: !serialSupport.customBaudRates && !serialSupport.baudRates.includes(v),
              }))}
            />
          </ConnectionField>
        )}
      />
      <Controller
        name="dataBits"
        control={control}
        render={({ field }) => (
          <ConnectionField label={t("connection.dataBits")}>
            <Select
              aria-label={t("connection.dataBits")}
              title=""
              value={field.value}
              onChange={(v) => field.onChange(v)}
              options={[7, 8].map((v) => ({
                disabled: !serialSupport.dataBits.includes(v),
                value: v,
                label: t("connection.bitCount", { count: v }),
                title: "",
              }))}
            />
          </ConnectionField>
        )}
      />
      <Controller
        name="stopBits"
        control={control}
        render={({ field }) => (
          <ConnectionField label={t("connection.stopBits")}>
            <Select
              aria-label={t("connection.stopBits")}
              title=""
              value={field.value}
              onChange={(v) => field.onChange(v)}
              options={[1, 1.5, 2].map((v) => ({
                disabled: !serialSupport.stopBits.includes(v),
                value: v,
                label: t("connection.bitCount", { count: v }),
                title: "",
              }))}
            />
          </ConnectionField>
        )}
      />
      <Controller
        name="parity"
        control={control}
        render={({ field }) => (
          <ConnectionField label={t("connection.parity")}>
            <Select
              aria-label={t("connection.parity")}
              title=""
              value={field.value}
              onChange={(v) => field.onChange(v)}
              options={[
                {
                  value: "none",
                  label: t("connection.parityNone"),
                  title: "",
                },
                {
                  value: "even",
                  label: t("connection.parityEven"),
                  title: "",
                },
                {
                  value: "odd",
                  label: t("connection.parityOdd"),
                  title: "",
                },
              ]}
            />
          </ConnectionField>
        )}
      />
      <FlowControlField model={model} />
    </div>
  );
}

function FlowControlField({ model }: { model: ReturnType<typeof useConnectionForm> }) {
  const { control, serialSupport } = model.connectionProfileModel;
  const { t } = model.connectionStateModel;
  return (
    <Controller
      name="flowControl"
      control={control}
      render={({ field }) => (
        <ConnectionField label={t("connection.flowControl")}>
          <Select
            aria-label={t("connection.flowControl")}
            title=""
            value={field.value}
            onChange={(v) => field.onChange(v)}
            options={[
              {
                value: "off",
                label: t("connection.flowOff"),
                title: "",
              },
              {
                value: "rts-cts",
                label: t("connection.flowRtsCts"),
                title: "",
                disabled: !serialSupport.flowControl.includes("rts-cts"),
              },
              {
                value: "xon-xoff",
                label: t("connection.flowXonXoff"),
                title: "",
                disabled: !serialSupport.flowControl.includes("xon-xoff"),
              },
            ]}
          />
        </ConnectionField>
      )}
    />
  );
}
