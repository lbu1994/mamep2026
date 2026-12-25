import Descriptions from "antd/es/descriptions";
import Space from "antd/es/space";
import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import { type PluginManifest } from "@mamep2026/plugin-api/host";
import { permissionLabel } from "./permission-label";
import { PlatformTag } from "./PlatformTag";
import type { useManagerState } from "./usePluginManager";

export function useManifestInstall(managerStateModel: ReturnType<typeof useManagerState>) {
  const { registry, message, t, modal, host, forceRender } = managerStateModel;
  /** Confirm a validated manifest-only package before registering contributions. */
  const handleManifestText = (manifest: PluginManifest): void => {
    if (registry === null) return;
    const supported = registry.checkExecutionSupport(manifest);
    if (!supported.ok) {
      message.error(t(supported.error.userMessageKey));
      return;
    }
    void modal.confirm({
      centered: true,
      width: 600,
      className: "plugin-install",
      title: t("plugins.installConfirmTitle"),
      content: (
        <div className="plugin-install__summary">
          <Typography.Paragraph type="secondary">
            {t("plugins.installConfirmWarning")}
          </Typography.Paragraph>
          <Descriptions className="plugin-install__card" column={1} size="small">
            <Descriptions.Item label={t("plugins.name")}>
              <Typography.Text strong>{manifest.name}</Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.author")}>
              {manifest.author ?? "—"}
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.version")}>{manifest.version}</Descriptions.Item>
            <Descriptions.Item label={t("plugins.apiVersion")}>
              {manifest.apiVersion}
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.requiredCapabilities")}>
              {manifest.requiredCapabilities.length > 0 ? (
                <Space size={[4, 4]} wrap>
                  {manifest.requiredCapabilities.map((capability) => (
                    <Tag key={capability}>{capability}</Tag>
                  ))}
                </Space>
              ) : (
                "—"
              )}
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.entry")}>
              {manifest.entry !== undefined ? (
                <Space size={4} wrap>
                  {manifest.entry.web !== undefined ? <Tag>{t("plugins.entryWeb")}</Tag> : null}
                  {manifest.entry.node !== undefined ? <Tag>{t("plugins.entryNode")}</Tag> : null}
                  <Typography.Text type="secondary">
                    {t("plugins.entryNotExecuted")}
                  </Typography.Text>
                </Space>
              ) : (
                "—"
              )}
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.permissions")}>
              {manifest.permissions.length > 0 ? (
                <Space size={[4, 4]} wrap>
                  {manifest.permissions.map((permission) => (
                    <Tag key={permission}>{permissionLabel(t, permission)}</Tag>
                  ))}
                </Space>
              ) : (
                "—"
              )}
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.platform")}>
              <Space size={4}>
                <PlatformTag name={t("plugins.platformWeb")} supported={manifest.platform.web} />
                <PlatformTag name={t("plugins.platformNode")} supported={manifest.platform.node} />
              </Space>
            </Descriptions.Item>
          </Descriptions>
        </div>
      ),
      okText: t("plugins.installConfirmOk"),
      cancelText: t("connection.cancel"),
      onOk: async () => {
        const result = registry.register(manifest, { source: "installed" });
        if (!result.ok) {
          message.error(t(result.error.userMessageKey));
          return;
        }
        // 安装成功必须以持久化成功为准：保存失败时回滚，避免“安装成功”后刷新即丢失。
        const saved = host === null ? undefined : await host.flushPlugins();
        if (saved !== undefined && !saved.ok) {
          registry.unregister(manifest.id);
          message.error(t(saved.error.userMessageKey));
          forceRender((v) => v + 1);
          return;
        }
        message.success(t("plugins.installSuccess"));
        forceRender((v) => v + 1);
      },
    });
  };

  return { handleManifestText };
}
