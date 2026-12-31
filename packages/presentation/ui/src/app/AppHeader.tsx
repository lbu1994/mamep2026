import Button from "antd/es/button";
import Layout from "antd/es/layout";
import Tooltip from "antd/es/tooltip";
import { SidebarGlyph } from "../assets/SidebarGlyph";
import { SettingOutlined } from "@ant-design/icons";
import type { useWorkbench } from "./hooks/useWorkbench";

// 弹窗关闭后焦点会回到顶栏，纯文字提示不能挡住下方工具栏的鼠标操作。
const headerTooltipStyles = { root: { pointerEvents: "none" } } as const;

export function AppHeader({
  model,
  setTabSlot,
}: {
  model: ReturnType<typeof useWorkbench>;
  setTabSlot: (node: HTMLDivElement | null) => void;
}) {
  const {
    toolPagesModel, sheetGroupsModel, shellLayoutModel, shellStartupModel,
    connectionActionsModel, workspaceSelectionModel,
  } = model;
  const { t, toolItems, host } = toolPagesModel;
  const {
    isMobileLayout,
    mobileSidebarOpen,
    sidebarCollapsed,
    setMobileSidebarOpen,
    setPanelLayout,
  } = shellLayoutModel;
  const {
    deviceName,
    protocolLabel,
    connectionActionLabel,
    handleConnectToggle,
    connectionControlLabel,
    connSpec,
    headerStateLabel,
  } = connectionActionsModel;
  const { connectionState, openConnectionSettings, openSettings } = workspaceSelectionModel;
  const settingsLabel = t("topbar.connectionSettings");
  const summary = `${deviceName} · Modbus ${protocolLabel} · ${headerStateLabel}`;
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
          {host?.simulation ? <Button shape="round" type="primary" className="simulation-status" title={t("simulation.options")} onClick={openConnectionSettings}>
            <span aria-hidden="true">◈</span><span className="mamep-header__device">{t("simulation.device")} · </span>
            <span role="status">{t(connectionState === "connected" ? "simulation.active" : "simulation.error")}</span>
          </Button> : <><Tooltip title={`${settingsLabel} · ${summary}`} trigger={["hover", "focus"]} styles={headerTooltipStyles}>
            <button
              type="button"
              className="connection-target"
              aria-label={settingsLabel}
              aria-description={summary}
              aria-haspopup="dialog"
              onClick={openConnectionSettings}
            >
              <SidebarGlyph name="plug" />
              <span className="mamep-header__device">{deviceName}</span>
              <span className="connection-target__protocol">{protocolLabel}</span>
              <SidebarGlyph name="right" className="connection-target__arrow" />
            </button>
          </Tooltip>
          <Tooltip title={connectionActionLabel} trigger={["hover", "focus"]} styles={headerTooltipStyles}>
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
          </Tooltip></>}
        </div>
        <Tooltip title={t("topbar.settings")} trigger={["hover", "focus"]} styles={headerTooltipStyles}>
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
