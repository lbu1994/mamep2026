import { managerKey } from "../features/devices/state";
import { useTranslation } from "react-i18next";
import Button from "antd/es/button";
import Layout from "antd/es/layout";
import Tooltip from "antd/es/tooltip";
import { SidebarGlyph } from "../assets/SidebarGlyph";
import { MessageOutlined, SettingOutlined } from "@ant-design/icons";
import { isCoreSheetType } from "@mamep2026/domain";
import {
  loadConnectionSettingsModalModule,
  loadSettingsDrawerModule,
} from "../shared/overlay/overlay-modules";
import { TabName } from "./SheetTabs";
import type { useSidebar } from "./AppSidebar";
import type { useToolPages } from "./hooks/useToolPages";
import type { useShellStartup } from "./hooks/useShellStartup";
import type { useWorkspaceSelection } from "./hooks/useWorkspaceSelection";
import type { useSheetGroups } from "./hooks/useSheetGroups";
import type { useShellLayout } from "./hooks/useShellLayout";
import type { useConnectionActions } from "./hooks/useConnectionActions";

export function useHeader(
  toolPagesModel: ReturnType<typeof useToolPages>,
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  shellLayoutModel: ReturnType<typeof useShellLayout>,
  shellStartupModel: ReturnType<typeof useShellStartup>,
  sidebarModel: ReturnType<typeof useSidebar>,
  connectionActionsModel: ReturnType<typeof useConnectionActions>,
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
) {
  const { t, activeTool } = toolPagesModel;
  const { currentSheet } = sheetGroupsModel;
  const {
    isMobileLayout,
    mobileSidebarOpen,
    sidebarCollapsed,
    setMobileSidebarOpen,
    setPanelLayout,
    setMobilePanelOpen,
  } = shellLayoutModel;
  const { shellBodyReady } = shellStartupModel;
  const { deviceName } = sidebarModel;
  const {
    connectionActionLabel,
    handleConnectToggle,
    connectionControlLabel,
    connSpec,
    headerStateLabel,
  } = connectionActionsModel;
  const { connectionState, openSettings } = workspaceSelectionModel;
  const deviceLabel = useTranslation().i18n.language.startsWith("zh")
    ? "设备管理"
    : "Device Manager";
  const headerSection = activeTool === managerKey ? deviceLabel : t(
    activeTool || (currentSheet && !isCoreSheetType(currentSheet.type))
      ? "sidebar.pluginFeatures"
      : "sidebar.registerTables",
  );
  const sheetName = activeTool === null ? currentSheet?.name : undefined;
  const header = (
    <Layout.Header className="mamep-header">
      <div className="mamep-header__location">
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
        <span className="mamep-header__workspace">{t("sidebar.workspace")}</span>
        <SidebarGlyph name="right" className="mamep-header__separator" />
        {sheetName && (
          <>
            <span className="mamep-header__section">{headerSection}</span>
            <SidebarGlyph name="right" className="mamep-header__separator" />
          </>
        )}
        <strong className="mamep-header__page" title={sheetName || headerSection}>
          {sheetName ? <TabName name={sheetName} /> : headerSection}
        </strong>
      </div>
      {shellBodyReady && (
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
                onPointerEnter={() => void loadConnectionSettingsModalModule()}
                onFocus={() => void loadConnectionSettingsModalModule()}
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
              onPointerEnter={() => void loadSettingsDrawerModule()}
              onFocus={() => void loadSettingsDrawerModule()}
            />
          </Tooltip>
        </div>
      )}
    </Layout.Header>
  );

  return { header };
}
