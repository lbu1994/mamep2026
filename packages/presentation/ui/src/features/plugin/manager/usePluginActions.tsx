import Button from "antd/es/button";
import Switch from "antd/es/switch";
import { DeleteOutlined, ReloadOutlined } from "@ant-design/icons";
import { pageListSchema, type PluginManifest } from "@mamep2026/plugin-api/host";
import { openPluginPage } from "../tool-windows";
import { useAppStore } from "../../../state/app-store";
import type { useManagerState } from "./usePluginManager";
import type { usePluginSource } from "./usePluginSource";
import type { useManagerCleanup } from "./useManagerCleanup";

export function usePluginActions(
  managerStateModel: ReturnType<typeof useManagerState>,
  pluginSourceModel: ReturnType<typeof usePluginSource>,
  managerCleanupModel: ReturnType<typeof useManagerCleanup>,
) {
  const { registry, i18n, t, host, message, forceRender, reloading, setReloading } =
    managerStateModel;
  const { handlePluginSourceText } = pluginSourceModel;
  const { handleUninstall } = managerCleanupModel;
  const pluginActions = (plugin: PluginManifest) => (
    <div className="plugin-manager__actions">
      {registry?.isEnabled(plugin.id) &&
        pageListSchema
          .safeParse(plugin.contributes.pages)
          .data?.filter((page) => page.placement === "command")
          .map((page) => (
            <Button
              key={page.id}
              onClick={() => {
                useAppStore.getState().setSettingsModalOpen(false);
                openPluginPage(plugin.id, page);
              }}
            >
              {(i18n.language.startsWith("zh") && page.title["zh-CN"]) || page.title["en-US"]}
            </Button>
          ))}
      <label className="plugin-manager__toggle">
        <span>{t("plugins.enabled")}</span>
        <Switch
          aria-label={t("plugins.enableNamed", {
            name: plugin.name,
          })}
          checked={registry?.isEnabled(plugin.id) ?? false}
          onChange={async (checked) => {
            const result = await host?.setPluginEnabled(plugin.id, checked);
            if (result !== undefined && !result.ok) message.error(t(result.error.userMessageKey));
            forceRender((v) => v + 1);
          }}
        />
      </label>
      {registry?.getHostState(plugin.id)?.stage === "failed" &&
      host?.reloadHostPlugin !== undefined ? (
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={reloading === plugin.id}
          disabled={reloading !== null || !registry.isEnabled(plugin.id)}
          onClick={async () => {
            setReloading(plugin.id);
            try {
              const result = await host.reloadHostPlugin?.(plugin.id);
              if (result !== undefined && !result.ok) message.error(t(result.error.userMessageKey));
            } finally {
              setReloading(null);
            }
          }}
        >
          {t("plugins.reloadHost")}
        </Button>
      ) : null}
      {registry?.getResources(plugin.id) !== null && !registry?.isEnabled(plugin.id) ? (
        <Button
          onClick={() => {
            const stored = registry
              ?.snapshot()
              .plugins.find((entry) => entry.manifest.id === plugin.id);
            if (stored?.resources === undefined || stored.integrity === undefined) {
              message.error(t("errors.pluginPackageInvalid"));
              return;
            }
            void handlePluginSourceText(
              JSON.stringify({
                format: "mamep-plugin",
                schemaVersion: 0,
                manifest: stored.manifest,
                resources: stored.resources,
                integrity: stored.integrity,
              }),
            );
          }}
        >
          {t("plugins.confirmPermissions")}
        </Button>
      ) : null}
      {registry?.getSource(plugin.id) === "installed" ? (
        <Button
          danger
          icon={<DeleteOutlined aria-hidden="true" />}
          onClick={() => handleUninstall(plugin.id)}
        >
          {t("plugins.uninstall")}
        </Button>
      ) : null}
    </div>
  );
  return { pluginActions };
}
