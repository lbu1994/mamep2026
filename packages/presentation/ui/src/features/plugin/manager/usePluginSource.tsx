import Descriptions from "antd/es/descriptions";
import Space from "antd/es/space";
import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import { getRequiredPluginExecution, type PermissionId } from "@mamep2026/plugin-api/host";
import { permissionLabel } from "./permission-label";
import type { useManagerState } from "./usePluginManager";

export function usePluginSource(managerStateModel: ReturnType<typeof useManagerState>) {
  const { registry, host, activeHostRef, message, t, installationRef, modal, forceRender } =
    managerStateModel;
  /**
   * Executable installation accepts versioned resource packages.
   * 1) Verify the manifest and all resource digests without executing code.
   * 2) Show the declared requirements and request consent before execution.
   * 3) Install using the declared mode only after the user confirms.
   */
  const handlePluginSourceText = async (text: string): Promise<void> => {
    if (registry === null || host === null || activeHostRef.current !== host) return;
    if (!host.capabilities.executablePlugins) {
      message.error(t("plugins.executableUnsupported"));
      return;
    }
    installationRef.current?.controller.abort();
    installationRef.current?.destroy?.();
    const installation: NonNullable<typeof installationRef.current> = {
      controller: new AbortController(),
    };
    installationRef.current = installation;
    const { signal } = installation.controller;
    const preview = await host.previewPluginEntry(text, "isolated", signal);
    if (signal.aborted) return;
    if (!preview.ok) {
      message.error(t(preview.error.userMessageKey));
      return;
    }
    const manifest = preview.value;
    const executionMode = getRequiredPluginExecution(manifest);
    const requiresSameProcess = executionMode === "same-process";
    const dialog = modal.confirm({
      ...(requiresSameProcess && { className: "plugin-execution-confirm" }),
      title: t("plugins.installConfirmTitle"),
      content: (
        <div>
          <Typography.Paragraph type="secondary">
            {t("plugins.installConfirmWarning")}
          </Typography.Paragraph>
          {requiresSameProcess ? (
            <Typography.Paragraph type="warning">
              {t("plugins.executionModeWarning")}
            </Typography.Paragraph>
          ) : (
            <Typography.Paragraph>{t("plugins.entryIsolated")}</Typography.Paragraph>
          )}
          {manifest.executionRequirements?.reason !== undefined ? (
            <Typography.Paragraph>
              {t("plugins.executionReason", {
                reason: manifest.executionRequirements.reason,
              })}
            </Typography.Paragraph>
          ) : null}
          <Descriptions column={1} size="small" style={{ marginTop: 12 }}>
            <Descriptions.Item label={t("plugins.name")}>
              <Typography.Text strong>{manifest.name}</Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.author")}>
              {manifest.author ?? "—"}
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.version")}>{manifest.version}</Descriptions.Item>
            <Descriptions.Item label={t("plugins.permissions")}>
              {manifest.permissions.length > 0 ? (
                <Space size={[4, 4]} wrap>
                  {manifest.permissions.map((permission: PermissionId) => (
                    <Tag key={permission}>{permissionLabel(t, permission)}</Tag>
                  ))}
                </Space>
              ) : (
                "—"
              )}
            </Descriptions.Item>
          </Descriptions>
        </div>
      ),
      okText: t(requiresSameProcess ? "plugins.authorizeSameProcess" : "plugins.installConfirmOk"),
      cancelText: t("connection.cancel"),
      focusable: { autoFocusButton: "cancel" },
      okButtonProps: { danger: requiresSameProcess },
      onCancel: () => installation.controller.abort(),
      afterClose: () => {
        installation.controller.abort();
        if (installationRef.current === installation) installationRef.current = null;
      },
      onOk: async () => {
        if (signal.aborted) return;
        const result = await host.installPluginEntry(text, executionMode);
        if (signal.aborted) return;
        if (!result.ok) {
          message.error(t(result.error.userMessageKey));
          return;
        }
        message.success(t("plugins.installSuccess"));
        forceRender((v) => v + 1);
      },
    });
    installation.destroy = () => dialog.destroy();
  };

  return { handlePluginSourceText };
}
