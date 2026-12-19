import Alert from "antd/es/alert";
import Segmented from "antd/es/segmented";
import Typography from "antd/es/typography";
import { Controller } from "react-hook-form";
import { BrowserCompatibilityBanner } from "../../app/BrowserCompatibilityBanner";
import type { useConnectionForm } from "./useConnectionForm";

export function ProtocolOptions({ model }: { model: ReturnType<typeof useConnectionForm> }) {
  const { compat, isMock, serialBlocked, control, supportsRtu, supportsTcp, supportError } =
    model.connectionProfileModel;
  const { t, host } = model.connectionStateModel;
  return (
    <>
      {compat && !compat.usable ? (
        <BrowserCompatibilityBanner compatibility={compat} isMock={isMock} />
      ) : serialBlocked ? (
        <Typography.Paragraph type="warning">
          {t("connection.unsupportedWebSerial")}
          <br />
          {t("connection.unsupportedWebSerialHint")}
        </Typography.Paragraph>
      ) : null}
      <Controller
        name="protocol"
        control={control}
        render={({ field }) => (
          <Segmented
            className="connection-settings__protocol"
            aria-label={t("connection.protocol")}
            block
            value={field.value}
            onChange={(value) => {
              if ((value === "rtu" && supportsRtu) || (value === "tcp" && supportsTcp))
                field.onChange(value);
            }}
            options={[
              {
                label: t("connection.protocolRtu"),
                value: "rtu",
                disabled: !supportsRtu,
                ...(!supportsRtu && {
                  tooltip: t("connection.rtuUnavailable"),
                }),
                title: "",
              },
              {
                label: t("connection.protocolTcp"),
                value: "tcp",
                disabled: !supportsTcp,
                ...(!supportsTcp && {
                  tooltip: t(
                    host?.platform === "browser"
                      ? "connection.browserTcpUnavailable"
                      : "errors.tcpUnsupported",
                  ),
                }),
                title: "",
              },
            ]}
          />
        )}
      />
      {supportError !== null ? (
        <Alert
          type="warning"
          showIcon
          title={t(supportError.userMessageKey)}
          description={supportError.technicalMessage}
        />
      ) : null}
    </>
  );
}
