import Descriptions from "antd/es/descriptions";
import Space from "antd/es/space";
import Tag from "antd/es/tag";
import Typography from "antd/es/typography";
import {
  isDeviceOnly,
  parsePluginJson,
  getRequiredPluginExecution,
  type PermissionId,
} from "@mamep2026/plugin-api/host";
import { permissionLabel } from "./permission-label";
import type { useManagerState } from "./usePluginManager";

export function usePluginSource(managerStateModel: ReturnType<typeof useManagerState>) {
  const { active, registry, host, activeHostRef, message, t, installationRef, modal, forceRender } =
    managerStateModel;
  /**
   * Executable installation accepts versioned resource packages.
   * 1) Verify the manifest and all resource digests without executing code.
   * 2) Show the declared requirements and request consent before execution.
   * 3) Install using the declared mode only after the user confirms.
   */
  const handlePluginSourceText = async (text: string): Promise<void> => {
    if (
      !active ||
      registry === null ||
      host === null ||
      (activeHostRef.current !== null && activeHostRef.current !== host)
    )
      return;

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
      modal.error({
        title: t(preview.error.userMessageKey),
        content: (
          <pre
            style={{
              whiteSpace: "pre-wrap",
              overflow: "auto",
              maxHeight: "50vh",
            }}
          >
            {preview.error.technicalMessage}
          </pre>
        ),
      });
      return;
    }
    const manifest = preview.value;
    const source = parsePluginJson(text);
    const deviceOnly = source.ok
      ? isDeviceOnly(manifest, source.value.resources)
      : !!manifest.contributes.deviceDescriptions;
    if (!deviceOnly && !host.capabilities.executablePlugins) {
      installation.controller.abort();
      message.error(t("plugins.executableUnsupported"));
      return;
    }
    let devices:
      | ReturnType<typeof import("../../devices/install").prepareInstall>
      | undefined;
    if (manifest.contributes.deviceDescriptions) {
      try {
        const { prepareInstall } = await import("../../devices/install");
        if (signal.aborted) return;
        devices = prepareInstall(
          manifest,
          text,
          source.ok ? source.value.resources : undefined,
        );
      } catch (error) {
        modal.error({
          title: manifest.name,
          content: <pre>{String(error)}</pre>,
        });
        return;
      }
    }
    const executionMode = getRequiredPluginExecution(manifest);
    const requiresSameProcess = executionMode === "same-process";
    const dialog = modal.confirm({
      centered: true,
      width: devices ? 850 : 600,
      className: requiresSameProcess ? "plugin-install plugin-execution-confirm" : "plugin-install",
      title: t("plugins.installConfirmTitle"),
      content: (
        <div className="plugin-install__summary">
          <Typography.Paragraph type="secondary">
            {t("plugins.installConfirmWarning")}
          </Typography.Paragraph>
          {deviceOnly ? (
            <Tag>JSON</Tag>
          ) : requiresSameProcess ? (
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
          <div className="plugin-install__card">
            {manifestDetails(manifest, t)}
            {devices?.content}
          </div>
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
        const run = () => host.installPluginEntry(text, executionMode);
        const result = await (
          devices ? devices.install(host, run) : run()
        ).catch((error: unknown) => {
          message.error(String(error));
          return null;
        });
        if (!result) return;
        if (signal.aborted) return;
        if (!result.ok) {
          message.error(t(result.error.userMessageKey));
          return;
        }
        if(devices) {
         const {installed}=await import("../../devices/feedback");
         installed(message,manifest.id,t("plugins.installSuccess"));
        } else message.success(t("plugins.installSuccess"));
        forceRender((v) => v + 1);
      },
    });
    installation.destroy = () => dialog.destroy();
  };

  return { handlePluginSourceText };
}
function manifestDetails(
  manifest: import("@mamep2026/plugin-api/host").PluginManifest,
  t: ReturnType<typeof useManagerState>["t"],
) {
  return (
    <Descriptions column={1} size="small">
      <Descriptions.Item label={t("plugins.name")}>
        <Typography.Text strong>{manifest.name}</Typography.Text>
      </Descriptions.Item>
      <Descriptions.Item label={t("plugins.author")}>
        {manifest.author ?? "—"}
      </Descriptions.Item>
      <Descriptions.Item label={t("plugins.version")}>
        {manifest.version}
      </Descriptions.Item>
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
  );
}
