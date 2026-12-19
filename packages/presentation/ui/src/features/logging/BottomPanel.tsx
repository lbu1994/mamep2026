import Badge from "antd/es/badge";
import Button from "antd/es/button";
import Tabs from "antd/es/tabs";
import {
  MessageOutlined,
  SwapOutlined,
  ControlOutlined,
  FormOutlined,
  AppstoreOutlined,
  DownOutlined,
  UpOutlined,
} from "@ant-design/icons";
import { PluginPanels } from "../plugin/plugin-contributions";
import { useBottomPanel } from "./useBottomPanel";

export interface BottomPanelProps {
  /**
   * 形态：
   * - `docked`（默认）：桌面常驻面板，可拖拽调高、可折叠；
   * - `drawer`：移动端底部抽屉内，高度由抽屉控制，**不套用折叠态也不渲染折叠按钮**。
   */
  variant?: "docked" | "drawer";
  onMinHeightChange?: (height: number) => void;
}

export function BottomPanel(props: BottomPanelProps = {}): React.ReactNode {
  const model = useBottomPanel(props);
  const {
    panelRef,
    collapsed,
    variant,
    activeTab,
    handleTabChange,
    inlineActions,
    t,
    toggleCollapsed,
    unseenError,
    pluginPanels,
    host,
  } = model.panelLayoutModel;
  const { tabActions } = model.panelActionsModel;
  const { withActions, notesTab } = model.notesTabModel;
  const { messagesTab } = model.messagesTabModel;
  const { commLogTab } = model.commLogTabModel;
  const { propertiesTab } = model.propertiesTabModel;
  return (
    <div
      ref={panelRef}
      className={
        collapsed
          ? "bottom-panel bottom-panel--collapsed"
          : variant === "drawer"
            ? "bottom-panel bottom-panel--drawer"
            : "bottom-panel"
      }
    >
      <Tabs
        size="small"
        activeKey={activeTab}
        onChange={handleTabChange}
        tabBarGutter={2}
        onTabClick={(key) => {
          if (collapsed && key === activeTab) handleTabChange(key);
        }}
        tabBarExtraContent={
          variant === "docked" && (
            <div className="bottom-panel__actions">
              {!collapsed && inlineActions && activeTab !== "plugins" && tabActions}
              <Button
                type="text"
                size="small"
                aria-expanded={!collapsed}
                aria-label={collapsed ? t("panel.expand") : t("panel.collapse")}
                icon={collapsed ? <UpOutlined /> : <DownOutlined />}
                onClick={toggleCollapsed}
              />
            </div>
          )
        }
        items={[
          {
            key: "messages",
            icon: <MessageOutlined aria-hidden />,
            label: (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                {t("panel.messages")}
                <Badge dot={unseenError} />
              </span>
            ),
            children: withActions("messages", messagesTab),
          },
          {
            key: "commlog",
            icon: <SwapOutlined aria-hidden />,
            label: t("panel.commLog"),
            children: commLogTab,
          },
          {
            key: "properties",
            icon: <ControlOutlined aria-hidden />,
            label: t("panel.properties"),
            children: withActions("properties", propertiesTab),
          },
          {
            key: "notes",
            icon: <FormOutlined aria-hidden />,
            label: t("panel.notes"),
            children: withActions("notes", notesTab),
          },
          ...(pluginPanels.length > 0
            ? [
                {
                  key: "plugins",
                  icon: <AppstoreOutlined aria-hidden />,
                  label: t("panel.plugins"),
                  children: (
                    <PluginPanels host={host} active={!collapsed && activeTab === "plugins"} />
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
