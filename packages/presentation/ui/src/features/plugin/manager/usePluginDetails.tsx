import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import { type PluginManifest } from "@mamep2026/plugin-api/host";
import { permissionLabel } from "./permission-label";
import { PlatformTag } from "./PlatformTag";
import type { useManagerState } from "./usePluginManager";

export function usePluginDetails(managerStateModel: ReturnType<typeof useManagerState>) {
  const { registry, t } = managerStateModel;
  const pluginDetails = (plugin: PluginManifest) => (
    <div className="plugin-manager__details">
      <div className="plugin-manager__identity">
        <Typography.Text strong>{plugin.name}</Typography.Text>
        <Tag>{plugin.version}</Tag>
        {registry?.getSource(plugin.id) === "installed" ? (
          <Tag color="green">{t("plugins.installedTag")}</Tag>
        ) : null}
      </div>
      <Typography.Text type="secondary">{plugin.description}</Typography.Text>
      {registry?.getHostState(plugin.id) !== undefined ? (
        <div data-testid={`host-plugin-state-${plugin.id}`}>
          <Tag>{t(`plugins.hostStage.${registry.getHostState(plugin.id)?.stage}`)}</Tag>
          {registry.getHostState(plugin.id)?.errors.map((error, index) => (
            <Typography.Paragraph key={index} type="danger">
              [{error.code}] {error.technicalMessage}
            </Typography.Paragraph>
          ))}
        </div>
      ) : null}
      <div className="plugin-manager__metadata">
        <Typography.Text type="secondary">
          {t("plugins.author")}: {plugin.author ?? "—"}
        </Typography.Text>
        <div className="plugin-manager__tags">
          <PlatformTag name={t("plugins.platformWeb")} supported={plugin.platform.web} />
          <PlatformTag name={t("plugins.platformNode")} supported={plugin.platform.node} />
        </div>
        {plugin.permissions.length > 0 ? (
          <div className="plugin-manager__tags">
            <Typography.Text type="secondary">{t("plugins.permissions")}:</Typography.Text>
            {plugin.permissions.map((permission) => (
              <Tag key={permission}>{permissionLabel(t, permission)}</Tag>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
  return { pluginDetails };
}
