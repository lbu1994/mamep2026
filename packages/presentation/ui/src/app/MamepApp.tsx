import { App as AntApp } from "antd";
import ConfigProvider from "antd/es/config-provider";
import Layout from "antd/es/layout";
import { useRef, useState, type PointerEvent } from "react";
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

const MIN_SIDEBAR_WIDTH = 120;
const MAX_SIDEBAR_RATIO = 0.4;

function DesktopSidebar({ model }: { model: ReturnType<typeof useWorkbench> }) {
  const { expandedSidebarWidth, setPanelLayout } = model.shellLayoutModel;
  const { sidebarBrand } = model.sidebarToolsModel;
  const { sidebarNav, sidebarFooter } = model.sidebarModel;
  const sidebar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; x: number; width: number; max: number } | null>(null);
  const [width, setWidth] = useState<number | null>(null);

  function resize(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const requested = start.width + Math.round(event.clientX - start.x);
    const next = Math.max(MIN_SIDEBAR_WIDTH, Math.min(start.max, requested));
    if (commit) {
      drag.current = null;
      setWidth(null);
      if (next !== start.width) setPanelLayout({ sidebarWidth: next });
    } else {
      setWidth(next);
    }
  }

  return (
    <>
      <div
        ref={sidebar}
        className="sheet-sidebar ant-layout-sider"
        style={{
          width: width ?? expandedSidebarWidth,
          minWidth: MIN_SIDEBAR_WIDTH,
          maxWidth: `${MAX_SIDEBAR_RATIO * 100}%`,
        }}
      >
        {sidebarBrand}
        {sidebarNav}
        {sidebarFooter}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        className="sidebar-panel__resize"
        onPointerDown={(event) => {
          const panel = sidebar.current;
          if (!panel?.parentElement || event.button !== 0 || drag.current) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            pointerId: event.pointerId,
            x: event.clientX,
            width: panel.offsetWidth,
            max: Math.floor(panel.parentElement.clientWidth * MAX_SIDEBAR_RATIO),
          };
        }}
        onPointerMove={(event) => resize(event, false)}
        onPointerUp={(event) => resize(event, true)}
        onLostPointerCapture={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return;
          drag.current = null;
          setWidth(null);
        }}
      >
        <span className="sidebar-panel__grip" aria-hidden="true" />
      </div>
    </>
  );
}

function MamepAppContent(props: MamepAppProps): React.ReactNode {
  const model = useWorkbench(props);
  const { effectiveThemeConfig } = model.appThemeModel;
  const { shellBodyReady } = model.shellStartupModel;
  const { isMobileLayout, sidebarCollapsed } = model.shellLayoutModel;
  return (
    <ConfigProvider
      theme={effectiveThemeConfig}
      drawer={OVERLAY_FOCUS_CONFIG}
      modal={OVERLAY_FOCUS_CONFIG}
    >
      <AntApp>
        <Layout className="workbench-shell">
          {shellBodyReady ? (
            <div className="mamep-main">
              {!isMobileLayout && !sidebarCollapsed && <DesktopSidebar model={model} />}
              {/* Keep plugin frames mounted when the sidebar appears or disappears. */}
              <AppWorkspace model={model} />
            </div>
          ) : (
            <AppStartupBootstrap />
          )}
        </Layout>

        <AppOverlays model={model} />
      </AntApp>
    </ConfigProvider>
  );
}
