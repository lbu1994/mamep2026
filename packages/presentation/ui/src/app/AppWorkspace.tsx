import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import Splitter from "antd/es/splitter";
import { AppHeader } from "./AppHeader";
import { SheetTabs } from "./SheetTabs";
import { PanelLauncher } from "./PanelLauncher";
import { useOpenedOnce } from "../shared/overlay/opened-once";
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
    mobilePanelOpen,
    launcher,
    setMobilePanelOpen,
    bottomPanelCollapsed,
    minPanelHeight,
    dragPanelHeight,
    bottomPanelHeight,
    setMinPanelHeight,
  } = model.shellLayoutModel;
  const { workspaceRecovery, bottomPanelReady } = model.shellStartupModel;
  const docked = !isMobileLayout && !bottomPanelCollapsed;
  // 首次显示前不加载底栏；已打开的插件由自身 retention 决定隐藏时是否销毁。
  const panelMounted = useOpenedOnce(docked && bottomPanelReady);
  const restoreFocus = useRef(false);
  const focusTabRef = useRef(false);
  useLayoutEffect(() => {
    if (!docked && restoreFocus.current) {
      restoreFocus.current = false;
      launcher.current?.focus({ preventScroll: true });
    }
  }, [docked, launcher]);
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
        className={docked ? "workspace--docked" : "workspace--undocked"}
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
        <Splitter.Panel className="workspace-content">
          <SheetTabs model={model} tabSlot={tabSlot} />
          <PanelLauncher
            ref={launcher}
            visible={isMobileLayout ? !mobilePanelOpen : bottomPanelCollapsed}
            onOpen={() => {
              if (isMobileLayout) setMobilePanelOpen(true);
              else {
                focusTabRef.current = true;
                setPanelLayout({ bottomPanelCollapsed: false });
              }
            }}
          />
        </Splitter.Panel>
        {!isMobileLayout && (docked || panelMounted) && (
          <Splitter.Panel
            className="workspace-bottom"
            size={docked ? Math.max(minPanelHeight, dragPanelHeight ?? bottomPanelHeight) : 0}
            resizable={docked}
            min={docked ? minPanelHeight : 0}
            max="60%"
          >
            {panelMounted && (
              <Suspense fallback={null}>
                <BottomPanel
                  visible={docked}
                  onMinHeightChange={setMinPanelHeight}
                  focusTabRef={focusTabRef}
                  onHide={() => {
                    restoreFocus.current = true;
                    setPanelLayout({ bottomPanelCollapsed: true });
                  }}
                />
              </Suspense>
            )}
          </Splitter.Panel>
        )}
      </Splitter>
    </div>
  );
}
