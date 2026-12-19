import { App as AntApp } from "antd";
import ConfigProvider from "antd/es/config-provider";
import Layout from "antd/es/layout";
import Splitter from "antd/es/splitter";
import { useAfterFirstPaint } from "./after-first-paint";
import { AppStartupBootstrap } from "../startup";
import { useAppStore } from "../state/app-store";
import type { FieldPerformanceSettings } from "../features/settings/local-performance-settings";
import { AppOverlays } from "./AppOverlays";
import { AppWorkspace } from "./AppWorkspace";
import { OVERLAY_FOCUS_CONFIG } from "./hooks/shell-layout";
import { useWorkbench } from "./hooks/useWorkbench";

export interface MamepAppProps {
  /** 生产组合根启用分阶段首屏；组件测试默认直接渲染完整界面。 */
  deferStartupContent?: boolean;
  /** 浏览器组合根注入的本地性能采样控制；其他平台不传。 */
  performanceSettings?: FieldPerformanceSettings | undefined;
  /** Show development controls independently of sampling state; hidden by default. */
  showPerformanceSettings?: boolean;
  /** Load sampling controls on Settings access only when explicitly visible. */
  requestPerformanceSettings?: (() => void) | undefined;
}

/**
 * 完整界面挂载门：生产组合根先保持轻量骨架，下一帧再把数十个 Store selector、
 * 主题派生和主壳组件作为可中断 transition 挂载。组件测试默认同步渲染。
 */
export function MamepApp(props: MamepAppProps = {}): React.ReactNode {
  const hostStatus = useAppStore((state) => state.hostStatus);
  const deferContent = props.deferStartupContent === true && hostStatus === "ready";
  const staged = useAfterFirstPaint(deferContent);

  if (hostStatus === "assembling" || (deferContent && !staged)) {
    return <AppStartupBootstrap />;
  }
  return <MamepAppContent {...props} deferStartupContent={deferContent} />;
}

function MamepAppContent(props: MamepAppProps): React.ReactNode {
  const model = useWorkbench(props);
  const { effectiveThemeConfig } = model.appThemeModel;
  const { shellBodyReady } = model.shellStartupModel;
  const {
    setDragSidebarWidth,
    setPanelLayout,
    isMobileLayout,
    sidebarCollapsed,
    dragSidebarWidth,
    expandedSidebarWidth,
  } = model.shellLayoutModel;
  const { sidebarBrand } = model.sidebarToolsModel;
  const { sidebarNav, sidebarFooter } = model.sidebarModel;
  return (
    <ConfigProvider
      theme={effectiveThemeConfig}
      drawer={OVERLAY_FOCUS_CONFIG}
      modal={OVERLAY_FOCUS_CONFIG}
    >
      <AntApp>
        <Layout className="workbench-shell">
          {shellBodyReady ? (
            <Splitter
              orientation="horizontal"
              className="mamep-main"
              style={{ flex: 1, minHeight: 0, minWidth: 0 }}
              classNames={{ dragger: "sidebar-panel__resize" }}
              draggerIcon={<span className="sidebar-panel__grip" aria-hidden="true" />}
              onResize={(sizes) => {
                const w = sizes[0];
                if (w !== undefined) setDragSidebarWidth(Math.round(w));
              }}
              onResizeEnd={(sizes) => {
                const w = sizes[0];
                if (w !== undefined) {
                  setPanelLayout({ sidebarWidth: Math.round(w) });
                  setDragSidebarWidth(null);
                }
              }}
            >
              {!isMobileLayout && !sidebarCollapsed && (
                <Splitter.Panel
                  key="sidebar"
                  className="sheet-sidebar ant-layout-sider"
                  size={dragSidebarWidth ?? expandedSidebarWidth}
                  min={120}
                  max="40%"
                >
                  {sidebarBrand}
                  {sidebarNav}
                  {sidebarFooter}
                </Splitter.Panel>
              )}
              <Splitter.Panel key="workspace">
                <AppWorkspace model={model} />
              </Splitter.Panel>
            </Splitter>
          ) : (
            <AppStartupBootstrap />
          )}
        </Layout>

        <AppOverlays model={model} />
      </AntApp>
    </ConfigProvider>
  );
}
