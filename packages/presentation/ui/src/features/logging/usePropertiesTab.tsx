import { Trans } from "react-i18next";
import type { FlowControl } from "@mamep2026/domain";
import type { usePanelLayout } from "./usePanelLayout";

export function usePropertiesTab(panelLayoutModel: ReturnType<typeof usePanelLayout>) {
  const { t, properties, propertiesRef, connectionState } = panelLayoutModel;
  const flowControlLabels: Record<FlowControl, string> = {
    off: t("panel.noFlow"),
    "rts-cts": t("panel.flowMode", { mode: t("connection.flowRtsCts") }),
    "xon-xoff": t("panel.flowMode", { mode: t("connection.flowXonXoff") }),
  };

  const parityLabels = new Map([
    ["none", t("panel.noParity")],
    ["even", t("panel.evenParity")],
    ["odd", t("panel.oddParity")],
  ]);

  const separator = <span className="comm-props__separator">/</span>;
  const propertiesTab = properties ? (
    <p ref={propertiesRef} className="comm-props">
      <strong
        className={
          /[a-z]{2,}/.test(properties.portLabel ?? "") ? "comm-props__mixed-case-device" : undefined
        }
      >
        {properties.portLabel || "—"}
      </strong>{" "}
      {separator}{" "}
      <span className="comm-props__status" data-conn-state={connectionState}>
        {t(`state.${connectionState}`)}
      </span>{" "}
      {separator}{" "}
      <Trans
        i18nKey={properties.protocol === "tcp" ? "panel.tcpSummary" : "panel.rtuSummary"}
        values={{
          baud: properties.baudRate,
          bits: properties.dataBits,
          stop: properties.stopBits,
          stopUnit: t("panel.stopBits", { count: properties.stopBits }),
          unit: properties.unitId ?? "—",
          timeout: properties.timeoutMs,
          retry: properties.retryCount,
        }}
        components={{
          sep: separator,
          value: <strong />,
          parity: <span>{parityLabels.get(properties.parity) ?? properties.parity}</span>,
          flow: <span>{flowControlLabels[properties.flowControl]}</span>,
        }}
      />
    </p>
  ) : (
    <div className="bottom-panel__empty">{t("panel.noProperties")}</div>
  );

  return { propertiesTab };
}
