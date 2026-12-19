import Typography from "antd/es/typography";
import type { useManagerState } from "./usePluginManager";

export function useManagerCleanup(managerStateModel: ReturnType<typeof useManagerState>) {
  const {
    host,
    unsupported,
    modal,
    t,
    setCleaning,
    message,
    activeHostRef,
    forceRender,
    registry,
  } = managerStateModel;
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

  return { handleCleanupUnsupported, handleUninstall };
}
