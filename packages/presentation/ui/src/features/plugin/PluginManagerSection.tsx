/**
 * 插件管理区块，嵌入 设置模态框的「Plugins」页签。
 * 插件管理统一从 Settings 进入。
 *
 * 功能与行为（安装卸载与隔离手动安装 + 同进程授权）：安装
 * （版本化 JSON 插件包）、启用/禁用、卸载（仅 installed）、加载错误展示；
 * 安装/卸载确认继续用 `App.useApp().modal.confirm`（渲染到 body portal，显示在设置模态框上方）。
 */
import Button from "antd/es/button";
import Listy from "antd/es/listy";
import Typography from "antd/es/typography";
import { ClearOutlined, UploadOutlined } from "@ant-design/icons";
import { usePluginManager } from "./manager/usePluginManager";

export function PluginManagerSection({ active = true }: { active?: boolean }): React.ReactNode {
  const model = usePluginManager(active);
  const { plugins, t, unsupported, cleaning, host, fileInputRef, hostError, loadErrors } =
    model.managerStateModel;
  const { handleCleanupUnsupported } = model.managerCleanupModel;
  const { handleInstallClick, handleFileInput } = model.pluginFileModel;
  const { pluginDetails } = model.pluginDetailsModel;
  const { pluginActions } = model.pluginActionsModel;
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
                {pluginDetails(plugin)}
                {pluginActions(plugin)}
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
