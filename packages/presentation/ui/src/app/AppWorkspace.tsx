import { lazy, Suspense, useState } from "react";
import Splitter from "antd/es/splitter";
import { AppHeader } from "./AppHeader";
import { SheetTabs } from "./SheetTabs";
import { COLLAPSED_BOTTOM_PANEL_HEIGHT } from "./hooks/shell-layout";
import type { useWorkbench } from "./hooks/useWorkbench";

const RecoveryBanner = lazy(() =>
  import("./RecoveryBanner").then((m) => ({
    default: m.RecoveryBanner,
  })),
);

export const BottomPanel = lazy(() =>
  import("../features/logging/BottomPanel").then((m) => ({
    default: m.BottomPanel,
  })),
);

export function AppWorkspace({ model }: { model: ReturnType<typeof useWorkbench> }) {
  const [tabSlot, setTabSlot] = useState<HTMLDivElement | null>(null);
  const {
    recoveryBannerMounted,
    setDragPanelHeight,
    setPanelLayout,
    isMobileLayout,
    bottomPanelCollapsed,
    minPanelHeight,
    dragPanelHeight,
    bottomPanelHeight,
    setMinPanelHeight,
  } = model.shellLayoutModel;
  const { workspaceRecovery, bottomPanelReady } = model.shellStartupModel;
  return (
    <div className="mamep-body">
      <AppHeader model={model} setTabSlot={setTabSlot} />
      {/* 工作区恢复提示：从备份恢复 / 恢复失败重建为空时展示 */}
      {recoveryBannerMounted && (
        <Suspense fallback={null}>
          <RecoveryBanner recovery={workspaceRecovery} />
        </Suspense>
      )}
      <Splitter
        orientation="vertical"
        style={{ flex: 1, minHeight: 0 }}
        classNames={{ dragger: "bottom-panel__resize" }}
        draggerIcon={<span className="bottom-panel__grip" aria-hidden="true" />}
        onResize={(sizes) => {
          const panelSize = sizes[1];
          if (panelSize !== undefined) {
            setDragPanelHeight(Math.round(panelSize));
          }
        }}
        onResizeEnd={(sizes) => {
          const panelSize = sizes[1];
          if (panelSize !== undefined) {
            setPanelLayout({
              bottomPanelHeight: Math.round(panelSize),
            });
            setDragPanelHeight(null);
          }
        }}
      >
        <Splitter.Panel>
          <SheetTabs model={model} tabSlot={tabSlot} />
        </Splitter.Panel>
        {!isMobileLayout && (
          <Splitter.Panel
            size={
              bottomPanelCollapsed
                ? COLLAPSED_BOTTOM_PANEL_HEIGHT
                : Math.max(minPanelHeight, dragPanelHeight ?? bottomPanelHeight)
            }
            resizable={!bottomPanelCollapsed}
            {...(bottomPanelCollapsed ? {} : { min: minPanelHeight, max: "60%" })}
          >
            {bottomPanelReady && (
              <Suspense fallback={null}>
                <BottomPanel onMinHeightChange={setMinPanelHeight} />
              </Suspense>
            )}
          </Splitter.Panel>
        )}
      </Splitter>
    </div>
  );
}
