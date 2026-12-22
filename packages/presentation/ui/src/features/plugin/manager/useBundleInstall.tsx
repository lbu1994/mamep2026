import Space from "antd/es/space";
import Typography from "antd/es/typography";
import {
  isDeviceOnly,
  getRequiredPluginExecution,
  type PermissionId,
  type PluginPackage,
} from "@mamep2026/plugin-api/host";
import { permissionLabel } from "./permission-label";
import { PlatformTag } from "./PlatformTag";
import type { useManagerState } from "./usePluginManager";

export function useBundleInstall(managerStateModel: ReturnType<typeof useManagerState>) {
  const { host, registry, activeHostRef, message, t, forceRender } = managerStateModel;
  const installBundle =
    (pending: PluginPackage[], skipped: number, signal: AbortSignal) => async () => {
      if (host === null || registry === null) return;
      let installedCount = 0;
      for (const plugin of pending) {
        if (signal.aborted || activeHostRef.current !== host) return;
        if (plugin.resources !== undefined) {
          const text = JSON.stringify(plugin);
          const mode = getRequiredPluginExecution(plugin.manifest);
          const preview = await host.previewPluginEntry(text, mode, signal);
          if (signal.aborted || activeHostRef.current !== host) return;
          if (!preview.ok) {
            message.error(t(preview.error.userMessageKey));
            forceRender((value) => value + 1);
            return;
          }
          const result = await host.installPluginEntry(text, mode);
          if (signal.aborted || activeHostRef.current !== host) return;
          if (!result.ok) {
            message.error(
              t("plugins.bundleInstallFailed", {
                name: plugin.manifest.name,
                reason: t(result.error.userMessageKey),
              }),
            );
            forceRender((value) => value + 1);
            return;
          }
        } else {
          const result = registry.register(plugin.manifest, {
            source: "installed",
          });
          if (!result.ok) {
            message.error(
              t("plugins.bundleInstallFailed", {
                name: plugin.manifest.name,
                reason: t(result.error.userMessageKey),
              }),
            );
            forceRender((value) => value + 1);
            return;
          }
          const saved = await host.flushPlugins();
          if (!saved.ok) {
            registry.unregister(plugin.manifest.id);
            message.error(
              t("plugins.bundleInstallFailed", {
                name: plugin.manifest.name,
                reason: t(saved.error.userMessageKey),
              }),
            );
            forceRender((value) => value + 1);
            return;
          }
        }
        installedCount += 1;
      }
      const label=t("plugins.bundleInstallSuccess",{installed:installedCount,skipped});
      const device=pending.find(p=>p.manifest.contributes.deviceDescriptions);
      if(device){
        const {installed}=await import("../../devices/feedback");
        installed(message,device.manifest.id,label);
      }else message.success(label);
      forceRender((value) => value + 1);
    };
  const bundleSummary = (
    pending: PluginPackage[],
    skipped: number,
    sameProcessCount: number,
    details: React.ReactNode[] = [],
  ) => {
    const requiresSameProcess = sameProcessCount > 0;
    const executionLabel = (plugin: PluginPackage): string =>
      isDeviceOnly(plugin.manifest, plugin.resources)
        ? "JSON"
        : getRequiredPluginExecution(plugin.manifest) === "same-process"
          ? t("plugins.sameProcess")
          : t("plugins.entryIsolated");

    return (
      <div>
        {details.map((item, i) => (
          <div key={i}>{item}</div>
        ))}
        <Typography.Paragraph type="secondary">
          {t("plugins.bundleInstallConfirmWarning")}
        </Typography.Paragraph>
        {requiresSameProcess ? (
          <Typography.Paragraph type="warning">
            {t("plugins.bundleExecutionModeWarning", {
              total: sameProcessCount,
            })}
          </Typography.Paragraph>
        ) : null}
        {skipped > 0 ? (
          <Typography.Paragraph type="secondary">
            {t("plugins.bundleInstallConfirmSkipped", { skipped })}
          </Typography.Paragraph>
        ) : null}
        <div style={{ maxHeight: 260, overflowY: "auto" }}>
          {pending.map((plugin) => (
            <div key={plugin.manifest.id} style={{ marginBottom: 10 }}>
              <Typography.Text strong>{plugin.manifest.name}</Typography.Text>{" "}
              <Typography.Text type="secondary">{plugin.manifest.version}</Typography.Text>
              <div>
                <Typography.Text type="secondary">
                  {t("plugins.permissions")}:{" "}
                  {plugin.manifest.permissions.length > 0
                    ? plugin.manifest.permissions
                        .map((permission: PermissionId) => permissionLabel(t, permission))
                        .join(", ")
                    : "—"}{" "}
                  · {t("plugins.executionMode")}: {executionLabel(plugin)}
                </Typography.Text>
              </div>
              <Space size={4}>
                <PlatformTag
                  name={t("plugins.platformWeb")}
                  supported={plugin.manifest.platform.web}
                />
                <PlatformTag
                  name={t("plugins.platformNode")}
                  supported={plugin.manifest.platform.node}
                />
              </Space>
            </div>
          ))}
        </div>
      </div>
    );
  };
  return { bundleSummary, installBundle };
}
