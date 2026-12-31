import { useTranslation } from "react-i18next";
import {
  useProtection,
  resolveProtection,
  saveProtectedTraces,
} from "../features/trace/studio/protection";
import { useTraceWindows } from "../features/trace/studio/registry";
import { useAppStore } from "../state/app-store";
import { lazy, Suspense } from "react";
import Drawer from "antd/es/drawer";
import Modal from "antd/es/modal";
import Typography from "antd/es/typography";
import { AppShortcutLayer } from "../shared/keyboard/AppShortcutLayer";
import { BottomPanel } from "./AppWorkspace";
import type { useWorkbench } from "./hooks/useWorkbench";

const SimulationSettings = lazy(() => import("../features/settings/SimulationSettings"));
const ConnectionSettingsModal = lazy(() =>
  import("./DeferredConnectionSettingsModal"),
);

const WorkspaceImportModal = lazy(() =>
  import("./DeferredWorkspaceImportModal"),
);

const TraceWindow = lazy(() =>
  import("../features/trace/TraceWindow").then((module) => ({
    default: module.TraceWindow,
  })),
);

const Studio = lazy(() => import("../features/trace/studio/Studio"));

function StudioWindows() {
  const epoch = useProtection((state) => state.epoch);
  const entries = useTraceWindows();
  const workspaceId = useAppStore((state) => state.workspace.workspaceId);
  return (
    <Suspense fallback={null}>
      {entries.map(
        ({ profile, sheetId }, index) =>
          sheetId && (
            <Studio
              key={epoch + ":" + workspaceId + profile.id}
              profile={profile}
              sheetId={sheetId}
              layer={index}
            />
          ),
      )}
    </Suspense>
  );
}

const SettingsDrawer = lazy(() =>
  import("./DeferredSettingsDrawer"),
);

function ProtectionDialog() {
  const { t } = useTranslation();
  const prompt = useProtection((s) => (s.saving ? null : s.prompt));
  return (
    <>
      {" "}
      {prompt && (
        <Modal
          open
          cancelText={t("connection.cancel")}
          rootClassName="ts-modal"
          title={t("trace.unsaved")}
          okText={t("trace.discard")}
          okButtonProps={{ danger: true }}
          footer={(nodes) => (
            <>
              {nodes}
              <button disabled={prompt.affected.some(c=>c.trigger.dirty)} className="ant-btn ant-btn-primary" onClick={() => saveProtectedTraces()}>
                {t("trace.archiveSave")}
              </button>
            </>
          )}
          onOk={() => resolveProtection(true)}
          onCancel={() => resolveProtection(false)}
        >
          {t("trace.protectTables", { count: prompt.affected.length })}{prompt.affected.some(c=>c.trigger.dirty)&&<p>{t("trace.trPending")}</p>}
        </Modal>
      )}
    </>
  );
}
export function AppOverlays({ model }: { model: ReturnType<typeof useWorkbench> }) {
  const profiles = useAppStore(
    (s) =>
      s.workspace.sheets.find((sheet) => sheet.sheetId === s.pendingDeleteSheetId)?.traceProfiles,
  );
  const {
    connectionModalMounted,
    workspaceImportMounted,
    mobileSidebarMounted,
    isMobileLayout,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    mobilePanelMounted,
    mobilePanelOpen,
    setMobilePanelOpen,
    traceWindowKeys,
    settingsMounted,
    deleteConfirmMounted,
    pendingDeleteSheetId,
    setPendingDeleteSheetId,
    bulkCloseMounted,
    pendingBulkClose,
    setPendingBulkClose,
    setHelpOpen,
  } = model.shellLayoutModel;
  const { t, host, performanceSettings, showPerformanceSettings } = model.toolPagesModel;
  const { sidebarBrand } = model.sidebarToolsModel;
  const { sidebarNav } = model.sidebarModel;
  const { bottomPanelReady } = model.shellStartupModel;
  const { documentationContributions, sheetMeta } = model.sheetGroupsModel;
  const { confirmDeleteSheet, closeLabel, confirmBulkClose, bulkCloseCount } =
    model.sheetNavigationModel;
  return (
    <>
      {connectionModalMounted && (
        <Suspense fallback={null}>
          {host?.simulation ? <SimulationSettings controls={host.simulation} /> : <ConnectionSettingsModal />}
        </Suspense>
      )}
      {workspaceImportMounted && (
        <Suspense fallback={null}>
          <WorkspaceImportModal />
        </Suspense>
      )}

      {/* 移动端抽屉：侧栏表列表 + 底部面板。
            开合为会话内状态（不入持久化）；返回键优先关它们（overlay-close 栈）。 */}
      {mobileSidebarMounted && (
        <Drawer
          placement="left"
          aria-label={t("sidebar.workspace")}
          closable={false}
          rootClassName="sheet-sidebar-drawer"
          open={isMobileLayout && mobileSidebarOpen}
          onClose={() => setMobileSidebarOpen(false)}
          size={240}
          className="mamep-mobile-drawer mamep-mobile-drawer--sidebar"
          styles={{ body: { padding: 0 } }}
        >
          <div className="sheet-sidebar sheet-sidebar--drawer">
            {sidebarBrand}
            {sidebarNav}
          </div>
        </Drawer>
      )}
      {mobilePanelMounted && (
        <Drawer
          placement="bottom"
          aria-label={t("mobile.panelTitle")}
          open={isMobileLayout && mobilePanelOpen}
          onClose={() => setMobilePanelOpen(false)}
          afterOpenChange={(open) => {
            if (!open && isMobileLayout) {
              model.shellLayoutModel.launcher.current?.focus({ preventScroll: true });
            }
          }}
          size="60vh"
          className="mamep-mobile-drawer mamep-mobile-drawer--panel"
          styles={{ body: { padding: 0 } }}
        >
          {bottomPanelReady && (
            <Suspense fallback={null}>
              <BottomPanel variant="drawer" visible={isMobileLayout && mobilePanelOpen} />
            </Suspense>
          )}
        </Drawer>
      )}
      <StudioWindows />
      <ProtectionDialog />
      {traceWindowKeys.map((rowId, windowIndex) => (
        <Suspense key={rowId} fallback={null}>
          <TraceWindow rowId={rowId} windowIndex={windowIndex} />
        </Suspense>
      ))}

      {settingsMounted && (
        <Suspense fallback={null}>
          <SettingsDrawer
            documentationContributions={documentationContributions}
            host={host}
            performanceSettings={performanceSettings}
            showPerformanceSettings={showPerformanceSettings}
          />
        </Suspense>
      )}

      {deleteConfirmMounted && (
        <Modal
          title={t("table.deleteConfirmTitle")}
          open={pendingDeleteSheetId !== null}
          onCancel={() => setPendingDeleteSheetId(null)}
          onOk={confirmDeleteSheet}
          cancelText={t("connection.cancel")}
          okType="default"
          okText={t("table.deleteOk")}
          okButtonProps={{ danger: true }}
        >
          <Typography.Text>
            {t("table.deleteConfirmContent", {
              name: sheetMeta.find((sheet) => sheet.sheetId === pendingDeleteSheetId)?.name ?? "",
            })}
          </Typography.Text>
          {!!profiles?.length && (
            <p>
              {t("trace.deleteNotice", {
                count: profiles.length,
                opened: profiles.filter((p) => p.open).length,
              })}
            </p>
          )}
        </Modal>
      )}

      {bulkCloseMounted && (
        <Modal
          title={t(`table.${closeLabel}ConfirmTitle`)}
          open={pendingBulkClose !== null}
          onCancel={() => setPendingBulkClose(null)}
          onOk={confirmBulkClose}
          okText={t("table.closeTabs")}
          cancelText={t("connection.cancel")}
        >
          <Typography.Text>
            {t(`table.${closeLabel}ConfirmContent`, { count: bulkCloseCount })}
          </Typography.Text>
        </Modal>
      )}

      <AppShortcutLayer
        onOpenHelp={() => setHelpOpen(true)}
        openDrawer={isMobileLayout ? setMobilePanelOpen : undefined}
      />
    </>
  );
}
