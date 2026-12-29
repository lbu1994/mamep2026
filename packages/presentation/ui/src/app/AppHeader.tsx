import Button from "antd/es/button";
import Layout from "antd/es/layout";
import Tooltip from "antd/es/tooltip";
import { SidebarGlyph } from "../assets/SidebarGlyph";
import { MessageOutlined, SettingOutlined } from "@ant-design/icons";
import type { useWorkbench } from "./hooks/useWorkbench";

export function AppHeader({
  model,
  setTabSlot,
}: {
  model: ReturnType<typeof useWorkbench>;
  setTabSlot: (node: HTMLDivElement | null) => void;
}) {
  const {
    toolPagesModel, sheetGroupsModel, shellLayoutModel, shellStartupModel,
    sidebarModel, connectionActionsModel, workspaceSelectionModel,
  } = model;
  const { t, toolItems } = toolPagesModel;
  const {
    isMobileLayout,
    mobileSidebarOpen,
    sidebarCollapsed,
    setMobileSidebarOpen,
    setPanelLayout,
    setMobilePanelOpen,
  } = shellLayoutModel;
  const { deviceName } = sidebarModel;
  const {
    connectionActionLabel,
    handleConnectToggle,
    connectionControlLabel,
    connSpec,
    headerStateLabel,
  } = connectionActionsModel;
  const { connectionState, openSettings } = workspaceSelectionModel;
  return (
    <Layout.Header className="mamep-header">
      <Button
        size="small"
        type="text"
        className={isMobileLayout ? "mamep-header__menu" : "sheet-sidebar__collapse"}
        aria-label={t(isMobileLayout ? "mobile.openTables" : "topbar.toggleSidebar")}
        aria-expanded={isMobileLayout ? mobileSidebarOpen : !sidebarCollapsed}
        title={t(isMobileLayout ? "mobile.openTables" : "topbar.toggleSidebar")}
        icon={<SidebarGlyph name="sidebar" />}
        onClick={() =>
          isMobileLayout
            ? setMobileSidebarOpen(true)
            : setPanelLayout({ sidebarCollapsed: !sidebarCollapsed })
        }
      />
      <div className="mamep-header__tabs" ref={setTabSlot}>
        {shellStartupModel.workspaceContentReady && !sheetGroupsModel.currentSheet && !toolItems.length && (
          <strong>{t("sidebar.registerTables")}</strong>
        )}
      </div>
      <div className="mamep-header__group">
        <div className="mamep-header__connection">
          <span className="mamep-header__device" title={deviceName || undefined}>
            {deviceName || t("connection.noDeviceSelected")}
          </span>
          <Tooltip title={connectionActionLabel} trigger={["hover", "focus"]}>
            <Button
              size="small"
              className="connection-cluster__button"
              onClick={handleConnectToggle}
              aria-label={connectionControlLabel}
              aria-disabled={connSpec.action === null}
              data-conn-state={connectionState}
              data-conn-action={connSpec.action?.kind ?? "busy"}
            >
              <span
                aria-hidden="true"
                className={`conn-btn__dot${connSpec.pulsing ? " conn-btn__dot--pulse" : ""}`}
                style={{ color: connSpec.dotColor }}
              />
              <span className="connection-cluster__state" role="status" aria-live="polite">
                {headerStateLabel}
              </span>
            </Button>
          </Tooltip>
        </div>
        {isMobileLayout && (
          <Tooltip title={t("mobile.openPanel")} trigger={["hover", "focus"]}>
            <Button
              type="text"
              icon={<MessageOutlined />}
              aria-label={t("mobile.openPanel")}
              onClick={() => setMobilePanelOpen(true)}
            />
          </Tooltip>
        )}
        <Tooltip title={t("topbar.settings")} trigger={["hover", "focus"]}>
          <Button
            type="text"
            className="app-settings-button"
            icon={<SettingOutlined />}
            aria-label={t("topbar.settings")}
            onClick={openSettings}
          />
        </Tooltip>
      </div>
    </Layout.Header>
  );
}
