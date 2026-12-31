import { useState } from "react";
import { useTranslation } from "react-i18next";
import Button from "antd/es/button";
import { ExportOutlined } from "@ant-design/icons";
import type { AppHost } from "../../host/host";
import { useAppStore } from "../../state/app-store";

export function SimulationLauncher({ host }: { host: AppHost }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function launch() {
    if (!host.openSimulation || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await host.openSimulation(useAppStore.getState().workspace.preferences);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="settings-field">
      <span>
        {t("simulation.about")}
        {failed && <span role="alert">{t("simulation.failed")}</span>}
      </span>
      <Button
        icon={<ExportOutlined />}
        loading={busy}
        onClick={() => void launch()}
        aria-label={t("simulation.enter")}
      >
        {t("simulation.enter")}
      </Button>
    </div>
  );
}
