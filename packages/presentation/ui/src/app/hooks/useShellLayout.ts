import { useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { SheetId } from "@mamep2026/domain";
import { DEFAULT_BOTTOM_PANEL_HEIGHT } from "@mamep2026/domain";
import {
  useIsMobileLayout,
  useLayoutQuery,
  WIDE_LAYOUT_MEDIA_QUERY,
} from "../../shared/layout/breakpoints";
import { useOverlayClose } from "../../shared/overlay/overlay-close";
import { useAppStore } from "../../state/app-store";
import { useOpenedOnce } from "../../shared/overlay/opened-once";
import type { useShellStartup } from "./useShellStartup";
import type { useWorkspaceSelection } from "./useWorkspaceSelection";

export function useShellLayout(
  shellStartupModel: ReturnType<typeof useShellStartup>,
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
) {
  const { workspaceRecovery } = shellStartupModel;
  const { settingsOpen, setSettingsOpen } = workspaceSelectionModel;
  // Subscribe to ordered window keys. Activation moves a key last; samples keep
  // the order unchanged and do not rerender the window collection.
  const traceWindowKeys = useAppStore(
    useShallow((s) => s.traceWindowOrder.filter((rowId) => s.traceWindows[rowId] !== undefined)),
  );
  const appendTraceSample = useAppStore((s) => s.appendTraceSample);
  const setPanelLayout = useAppStore((s) => s.setPanelLayout);
  const sidebarCollapsed = useAppStore((s) => s.workspace.panelLayout.sidebarCollapsed);
  const sidebarWidth = useAppStore((s) => s.workspace.panelLayout.sidebarWidth);
  const bottomPanelCollapsed = useAppStore((s) => s.workspace.panelLayout.bottomPanelCollapsed);
  const bottomPanelHeight = useAppStore((s) => s.workspace.panelLayout.bottomPanelHeight);
  const closeSheet = useAppStore((s) => s.closeSheet);
  const openSheet = useAppStore((s) => s.openSheet);
  const deleteSheet = useAppStore((s) => s.deleteSheet);
  const duplicateSheet = useAppStore((s) => s.duplicateSheet);
  const moveSheetTo = useAppStore((s) => s.moveSheetTo);
  const pendingDeleteSheetId = useAppStore((s) => s.pendingDeleteSheetId);
  const setPendingDeleteSheetId = useAppStore((s) => s.setPendingDeleteSheetId);
  const pendingBulkClose = useAppStore((s) => s.pendingBulkClose);
  const setPendingBulkClose = useAppStore((s) => s.setPendingBulkClose);
  const deleteConfirmMounted = useOpenedOnce(pendingDeleteSheetId !== null);
  const bulkCloseMounted = useOpenedOnce(pendingBulkClose !== null);
  const closeOtherSheets = useAppStore((s) => s.closeOtherSheets);
  const closeSheetsToLeft = useAppStore((s) => s.closeSheetsToLeft);
  const closeSheetsToRight = useAppStore((s) => s.closeSheetsToRight);
  // 帮助/关于弹窗（PRD §8.3 键盘操作）：入 store 便于快捷键弹窗抑制。
  const setHelpOpen = useAppStore((s) => s.setHelpModalOpen);
  // 懒加载弹窗/抽屉的挂载门控（代码分割）：首次打开才挂载该组件（chunk 按需
  // 下载），此后常驻以保留 antd 关闭动画。弹窗自身的开合仍由其内部读 store 的 open 控制。
  // 连接设置弹窗只在宿主就绪后自动打开，启动阶段不加载表单依赖。
  const connectionModalOpen = useAppStore((s) => s.connectionModalOpen);
  const connectionModalMounted = useOpenedOnce(connectionModalOpen);
  const recoveryBannerOpen =
    workspaceRecovery !== null &&
    workspaceRecovery.recovered &&
    workspaceRecovery.source !== "none";
  const recoveryBannerMounted = useOpenedOnce(recoveryBannerOpen);
  const workspaceImportOpen = useAppStore((s) => s.workspaceImportDraft !== null);
  const workspaceImportMounted = useOpenedOnce(workspaceImportOpen);
  const settingsMounted = useOpenedOnce(settingsOpen);
  // Sheet 名重命名编辑态（组件/UI 层状态，不入全局 store）：页签头与侧边栏各自独立，
  // 互不驱动对方渲染；任一位置开始编辑时取消另一位置的编辑态，保证同一时刻至多一个。
  const [tabRenamingSheetId, setTabRenamingSheetId] = useState<SheetId | null>(null);
  const [sidebarRenamingSheetId, setSidebarRenamingSheetId] = useState<SheetId | null>(null);
  // 移动布局：< 1024px 时侧栏→左抽屉、底部面板→底部抽屉；
  // 同一阈值也决定顶栏次要操作的收纳（前为 1100px，现统一为 1023px，避免两套阈值打架）。
  const isMobileLayout = useIsMobileLayout();
  const wideLayout = useLayoutQuery(WIDE_LAYOUT_MEDIA_QUERY);
  const expandedSidebarWidth = sidebarWidth || (wideLayout ? 256 : 232);
  // 移动端两个抽屉的开合（会话内状态，不入持久化）：返回键优先关它们（见 overlay-close）。
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  // 移动抽屉在首次打开前不挂载，避免启动时为关闭状态构建两份侧栏/底部面板。
  const mobileSidebarMounted = useOpenedOnce(mobileSidebarOpen);
  const mobilePanelMounted = useOpenedOnce(mobilePanelOpen);
  useOverlayClose(settingsOpen, () => setSettingsOpen(false));
  useOverlayClose(mobileSidebarOpen, () => setMobileSidebarOpen(false));
  useOverlayClose(mobilePanelOpen, () => setMobilePanelOpen(false));
  // Splitter 受控 size 拖拽过程缓冲：onResize 更新本地，onResizeEnd 才持久化到 panelLayout（避免高频写 store）。
  const [dragPanelHeight, setDragPanelHeight] = useState<number | null>(null);
  const [minPanelHeight, setMinPanelHeight] = useState(DEFAULT_BOTTOM_PANEL_HEIGHT);
  // 侧边栏宽度拖拽缓冲：与底部面板同模式，onResize 更新本地、onResizeEnd 才写 store。
  const [dragSidebarWidth, setDragSidebarWidth] = useState<number | null>(null);
  const dragIndex = useRef<number | null>(null);
  const dragGroup = useRef<string | null>(null);
  // 侧边栏分组容器：antd Menu 无法通过 items 配置直接给 <li> 设 draggable，
  // 提交后在真实 DOM 上补齐（多个分组 Menu 统一经容器查找），保证表项可真实拖拽排序。
  const sidebarListRef = useRef<HTMLDivElement>(null);

  return {
    closeSheet,
    tabRenamingSheetId,
    setTabRenamingSheetId,
    recoveryBannerMounted,
    setDragPanelHeight,
    setPanelLayout,
    isMobileLayout,
    bottomPanelCollapsed,
    minPanelHeight,
    dragPanelHeight,
    bottomPanelHeight,
    setMinPanelHeight,
    connectionModalMounted,
    workspaceImportMounted,
    mobileSidebarMounted,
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
    setDragSidebarWidth,
    sidebarCollapsed,
    dragSidebarWidth,
    expandedSidebarWidth,
    sidebarListRef,
    sidebarRenamingSheetId,
    appendTraceSample,
    setSidebarRenamingSheetId,
    deleteSheet,
    closeOtherSheets,
    closeSheetsToLeft,
    closeSheetsToRight,
    moveSheetTo,
    duplicateSheet,
    sidebarWidth,
    openSheet,
    dragIndex,
    dragGroup,
  };
}
