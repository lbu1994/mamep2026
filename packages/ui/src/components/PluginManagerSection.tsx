/**
 * 插件管理区块，嵌入 设置模态框的「Plugins」页签。
 * 插件管理统一从 Settings 进入。
 *
 * 功能与行为（安装卸载与隔离手动安装 + 同进程授权）：安装
 * （JSON 插件包或兼容的单文件 JS）、启用/禁用、卸载（仅 installed）、加载错误展示；
 * 安装/卸载确认继续用 `App.useApp().modal.confirm`（渲染到 body portal，显示在设置模态框上方）。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { App as AntApp } from "antd";
import Button from "antd/es/button";
import Descriptions from "antd/es/descriptions";
import Listy from "antd/es/listy";
import Space from "antd/es/space";
import Switch from "antd/es/switch";
import Tag from "antd/es/tag";
import Tooltip from "antd/es/tooltip";
import Typography from "antd/es/typography";
import { CheckOutlined, ClearOutlined, DeleteOutlined, MinusOutlined, ReloadOutlined, UploadOutlined } from "@ant-design/icons";
import {
  PERMISSION_LABEL_KEYS,
  parsePluginJson,
  type PluginManifest,
  getRequiredPluginExecution,
  type PermissionId,
} from "@mamep2026/plugin-api";
import { useAppStore } from "../app-store";

/** 权限 → i18n 标签键映射：共享自 plugin-api，未登记权限回退显示原始字符串。 */
function permissionLabel(
  t: (key: string) => string,
  permission: PermissionId,
): string {
  const labelKey = PERMISSION_LABEL_KEYS[permission];
  return labelKey !== undefined ? t(labelKey) : permission;
}

function PlatformTag({ name, supported }: { name: string; supported: boolean }) {
  const { t } = useTranslation();
  const status = t(supported ? "plugins.platformSupported" : "plugins.platformUnavailable");
  return (
    <Tooltip title={status}>
      <Tag icon={supported ? <CheckOutlined aria-hidden /> : <MinusOutlined aria-hidden />}>
        {name}<span className="register-table__sr-only"> · {status}</span>
      </Tag>
    </Tooltip>
  );
}

export function PluginManagerSection({
  active = true,
}: {
  active?: boolean;
}): React.ReactNode {
  const { t } = useTranslation();
  const { message, modal } = AntApp.useApp();
  const host = useAppStore((s) => s.host);
  const registry = host?.pluginRegistry ?? null;
  useSyncExternalStore(
    (listener) => registry?.subscribe(listener) ?? (() => {}),
    () => registry?.getVersion() ?? 0,
  );
  const [reloading, setReloading] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [, forceRender] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeHostRef = useRef<typeof host>(null);
  const installationRef = useRef<{
    controller: AbortController;
    destroy?: () => void;
  } | null>(null);

  // Closing settings or replacing the host cancels loading and removes its dialog.
  useEffect(() => {
    activeHostRef.current = active ? host : null;
    return () => {
      activeHostRef.current = null;
      const installation = installationRef.current;
      installationRef.current = null;
      installation?.controller.abort();
      installation?.destroy?.();
    };
  }, [active, host]);

  const plugins = registry?.list() ?? [];
  const loadErrors = registry?.getLoadErrors() ?? [];
  const unsupported = registry?.getUnsupportedStoredPlugins() ?? [];
  const hostError = registry?.getHostError();

  /**
   * Executable installation accepts versioned JSON or legacy self-contained ESM.
   * 1) Verify package integrity, or preview legacy source in isolation.
   * 2) Show the declared requirements and request consent before execution.
   * 3) Install using the declared mode only after the user confirms.
   */
  const handlePluginSourceText = async (text: string): Promise<void> => {
    if (registry === null || host === null || activeHostRef.current !== host)
      return;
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
            <Typography.Paragraph>
              {t("plugins.entryIsolated")}
            </Typography.Paragraph>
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
            <Descriptions.Item label={t("plugins.version")}>
              {manifest.version}
            </Descriptions.Item>
            <Descriptions.Item label={t("plugins.permissions")}>
              {manifest.permissions.length > 0 ? (
                <Space size={[4, 4]} wrap>
                  {manifest.permissions.map((permission: PermissionId) => (
                    <Tag key={permission}>
                      {permissionLabel(t, permission)}
                    </Tag>
                  ))}
                </Space>
              ) : (
                "—"
              )}
            </Descriptions.Item>
          </Descriptions>
        </div>
      ),
      okText: t(
        requiresSameProcess
          ? "plugins.authorizeSameProcess"
          : "plugins.installConfirmOk",
      ),
      cancelText: t("connection.cancel"),
      focusable: { autoFocusButton: "cancel" },
      okButtonProps: { danger: requiresSameProcess },
      onCancel: () => installation.controller.abort(),
      afterClose: () => {
        installation.controller.abort();
        if (installationRef.current === installation)
          installationRef.current = null;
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

  /** Route a validated JSON package, retaining its integrity metadata for execution. */
  const handlePluginFileText = (text: string): void => {
    const parsed = parsePluginJson(text);
    if (!parsed.ok) {
      message.error(t(parsed.error.userMessageKey));
      return;
    }
    if (parsed.value.entrySource !== undefined) {
      void handlePluginSourceText(text);
      return;
    }
    handleManifestText(parsed.value.manifest);
  };

  /** Confirm a validated manifest-only package before registering contributions. */
  const handleManifestText = (manifest: PluginManifest): void => {
    if (registry === null) return;
    const supported = registry.checkExecutionSupport(manifest);
    if (!supported.ok) {
      message.error(t(supported.error.userMessageKey));
      return;
    }
    void modal.confirm({
      title: t("plugins.installConfirmTitle"),
      content: (
        <div>
          <Typography.Paragraph type="secondary">
            {t("plugins.installConfirmWarning")}
          </Typography.Paragraph>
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
                <Space size={4}>
                  {manifest.entry.web !== undefined ? (
                    <Tag>{t("plugins.entryWeb")}</Tag>
                  ) : null}
                  {manifest.entry.node !== undefined ? (
                    <Tag>{t("plugins.entryNode")}</Tag>
                  ) : null}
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
                    <Tag key={permission}>
                      {permissionLabel(t, permission)}
                    </Tag>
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

  /** 安装入口：按能力矩阵路由——file=桌面端文件对话框 / upload=浏览器客户端文件选择。 */
  const handleInstallClick = async (): Promise<void> => {
    if (host === null) return;
    const capability = host.capabilities.pluginInstall;
    if (capability === "unsupported") {
      message.error(t("plugins.installUnsupported"));
      return;
    }
    if (capability === "file") {
      const result = await host.openTextFile({
        suggestedName: "plugin-manifest.json",
      });
      if (!result.ok) {
        message.error(t(result.error.userMessageKey));
        return;
      }
      const content = result.value.content;
      if (content === null) {
        // 用户取消打开对话框：非错误。
        return;
      }
      handlePluginFileText(content);
      return;
    }
    // upload：浏览器客户端文件选择（隐藏 input）。
    fileInputRef.current?.click();
  };

  const handleFileInput = (
    event: React.ChangeEvent<HTMLInputElement>,
  ): void => {
    const file = event.target.files?.[0];
    // 允许重复选择同一文件。
    event.target.value = "";
    if (file === undefined) return;
    void file.text().then(handlePluginFileText);
  };

  /**
   * 清理解析失败的已安装插件记录：确认后删除并重新加载剩余插件。
   * 仅在诊断到不可用记录时按钮可点击。
   */
  const handleCleanupUnsupported = (): void => {
    if (host === null || unsupported.length === 0) return;
    void modal.confirm({
      title: t("plugins.cleanupUnsupportedTitle"),
      content: (
        <div>
          <Typography.Paragraph type="secondary">
            {t("plugins.cleanupUnsupportedWarning", {
              count: unsupported.length,
            })}
          </Typography.Paragraph>
          {unsupported.map((item) => (
            <Typography.Paragraph key={item.index}>
              [{item.errorCode}] {item.pluginId ?? "—"}
            </Typography.Paragraph>
          ))}
        </div>
      ),
      okText: t("plugins.cleanupUnsupportedConfirm"),
      cancelText: t("connection.cancel"),
      focusable: { autoFocusButton: "cancel" },
      okButtonProps: { danger: true },
      onOk: async () => {
        setCleaning(true);
        try {
          const result = await host.cleanupUnsupportedPlugins?.();
          if (result === undefined) {
            message.error(t("errors.pluginStoreError"));
            return;
          }
          if (!result.ok) {
            message.error(t(result.error.userMessageKey));
            return;
          }
          // 设置已关闭时不再提示或刷新（清理本身已生效）。
          if (activeHostRef.current !== host) return;
          message.success(
            t("plugins.cleanupUnsupportedSuccess", {
              count: result.value.removed,
            }),
          );
          forceRender((v) => v + 1);
        } finally {
          setCleaning(false);
        }
      },
    });
  };

  /**
   * 卸载插件：仅 installed 来源显示按钮；确认 →
   * registry.unregister（回收贡献点 + 持久化删除，由 PluginPersistenceCoordinator 承担）。
   */
  const handleUninstall = (pluginId: string): void => {
    if (registry === null) return;
    void modal.confirm({
      title: t("plugins.uninstallConfirmTitle"),
      content: (
        <Typography.Paragraph type="secondary">
          {t("plugins.uninstallConfirmWarning")}
        </Typography.Paragraph>
      ),
      okText: t("plugins.uninstallConfirmOk"),
      cancelText: t("connection.cancel"),
      focusable: { autoFocusButton: "cancel" },
      okButtonProps: { danger: true },
      onOk: () => {
        const result = registry.unregister(pluginId);
        if (!result.ok) {
          message.error(t(result.error.userMessageKey));
          return;
        }
        message.success(t("plugins.uninstallSuccess"));
        forceRender((v) => v + 1);
      },
    });
  };

  return (
    <div className="plugin-manager" data-testid="plugin-manager">
      <div className="settings-fields">
        <div className="settings-field plugin-manager__header">
          <span>
            {plugins.length
              ? t("plugins.listCount", { count: plugins.length })
              : t("plugins.empty")}
          </span>
          <div className="plugin-manager__header-actions">
            <Button
              type="text"
              danger
              icon={<ClearOutlined aria-hidden="true" />}
              disabled={unsupported.length === 0 || cleaning}
              loading={cleaning}
              onClick={handleCleanupUnsupported}
            >
              {t("plugins.cleanupUnsupported")}
            </Button>
            <Button icon={<UploadOutlined />} onClick={handleInstallClick}>
              {t("plugins.install")}
            </Button>
          </div>
        </div>
      </div>
      {host?.capabilities.pluginInstall === "upload" ? (
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: "none" }}
          onChange={handleFileInput}
          data-testid="plugin-manifest-file-input"
        />
      ) : null}
      {plugins.length > 0 && (
        <Listy
          rowKey={(plugin) => plugin.id}
          items={plugins}
          itemRender={(plugin) => (
            <div className="settings-fields">
              <div className="settings-field plugin-manager__record">
                <div className="plugin-manager__details">
                  <div className="plugin-manager__identity">
                    <Typography.Text strong>{plugin.name}</Typography.Text>
                    <Tag>{plugin.version}</Tag>
                    {registry?.getSource(plugin.id) === "installed" ? (
                      <Tag color="green">{t("plugins.installedTag")}</Tag>
                    ) : null}
                  </div>
                  <Typography.Text type="secondary">
                    {plugin.description}
                  </Typography.Text>
                  {registry?.getHostState(plugin.id) !== undefined ? (
                    <div data-testid={`host-plugin-state-${plugin.id}`}>
                      <Tag>
                        {t(
                          `plugins.hostStage.${registry.getHostState(plugin.id)?.stage}`,
                        )}
                      </Tag>
                      {registry
                        .getHostState(plugin.id)
                        ?.errors.map((error, index) => (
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
                        <Typography.Text type="secondary">
                          {t("plugins.permissions")}:
                        </Typography.Text>
                        {plugin.permissions.map((permission) => (
                          <Tag key={permission}>
                            {permissionLabel(t, permission)}
                          </Tag>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="plugin-manager__actions">
                  <label className="plugin-manager__toggle">
                    <span>{t("plugins.enabled")}</span>
                    <Switch
                      aria-label={t("plugins.enableNamed", {
                        name: plugin.name,
                      })}
                      checked={registry?.isEnabled(plugin.id) ?? false}
                      onChange={async (checked) => {
                        const result = await host?.setPluginEnabled(
                          plugin.id,
                          checked,
                        );
                        if (result !== undefined && !result.ok)
                          message.error(t(result.error.userMessageKey));
                        forceRender((v) => v + 1);
                      }}
                    />
                  </label>
                  {registry?.getHostState(plugin.id)?.stage === "failed" &&
                  host?.reloadHostPlugin !== undefined ? (
                    <Button
                      icon={<ReloadOutlined aria-hidden="true" />}
                      loading={reloading === plugin.id}
                      disabled={
                        reloading !== null || !registry.isEnabled(plugin.id)
                      }
                      onClick={async () => {
                        setReloading(plugin.id);
                        try {
                          const result = await host.reloadHostPlugin?.(
                            plugin.id,
                          );
                          if (result !== undefined && !result.ok)
                            message.error(t(result.error.userMessageKey));
                        } finally {
                          setReloading(null);
                        }
                      }}
                    >
                      {t("plugins.reloadHost")}
                    </Button>
                  ) : null}
                  {registry?.getEntrySource(plugin.id) !== null &&
                  !registry?.isEnabled(plugin.id) ? (
                    <Button
                      onClick={() => {
                        const stored = registry
                          ?.snapshot()
                          .plugins.find(
                            (entry) => entry.manifest.id === plugin.id,
                          );
                        if (
                          stored?.entrySource === undefined ||
                          stored.integrity === undefined
                        ) {
                          message.error(t("errors.pluginPackageInvalid"));
                          return;
                        }
                        void handlePluginSourceText(
                          JSON.stringify({
                            format: "mamep-plugin",
                            schemaVersion: 0,
                            manifest: stored.manifest,
                            entrySource: stored.entrySource,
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
              </div>
            </div>
          )}
        />
      )}
      {hostError ? (
        <Typography.Paragraph type="danger">
          [{hostError.code}] {hostError.technicalMessage}
        </Typography.Paragraph>
      ) : null}
      {loadErrors.length > 0 ? (
        <div>
          <Typography.Text strong>{t("plugins.loadErrors")}</Typography.Text>
          {loadErrors.map((error, index) => (
            <Typography.Paragraph key={index} type="danger">
              [{error.errorCode}] {error.message}
            </Typography.Paragraph>
          ))}
        </div>
      ) : null}
    </div>
  );
}
