import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../state/app-store";
import { scheduleAfterInput } from "../../features/register-table/editing/defer-user-commit";
import {
  loadConnectionSettingsModalModule,
  loadSettingsDrawerModule,
} from "../../shared/overlay/overlay-modules";
import type { useToolPages } from "./useToolPages";

export function useWorkspaceSelection(toolPagesModel: ReturnType<typeof useToolPages>) {
  const { showPerformanceSettings, requestPerformanceSettings } = toolPagesModel;
  // 再由 useMemo 派生稳定的 { sheetId, name } 元数据数组。
  const sheetIds = useAppStore(useShallow((s) => s.workspace.sheets.map((sh) => sh.sheetId)));
  const sheetNames = useAppStore(useShallow((s) => s.workspace.sheets.map((sh) => sh.name)));
  const sheetOpen = useAppStore(useShallow((s) => s.workspace.sheets.map((sh) => sh.open)));
  const sheetTypes = useAppStore(useShallow((s) => s.workspace.sheets.map((sh) => sh.type)));
  const allSheetMeta = useMemo(
    () =>
      sheetIds.map((sheetId, index) => ({
        sheetId,
        name: sheetNames[index] ?? "",
        open: sheetOpen[index] ?? true,
        // 表类型：侧边栏按协议分组用。
        type: sheetTypes[index] ?? "holding-register",
      })),
    [sheetIds, sheetNames, sheetOpen, sheetTypes],
  );
  // 当前活动表的 Slave Address（每表独立）：切换表/修改当前表值时
  // 同步到 host（会话请求使用当前表的值）。原语订阅不触发级联重渲染。
  const connectionState = useAppStore((s) => s.connectionState);
  const setConnectionState = useAppStore((s) => s.setConnectionState);
  const activeSheetId = useAppStore((s) => s.activeSheetId ?? s.workspace.activeSheetId);
  const setActiveSheetId = useAppStore((s) => s.setActiveSheetId);
  const setConnectionModalOpen = useAppStore((s) => s.setConnectionModalOpen);
  // Header Connect 直连：读存储 profile / 会话内已选串口 / 连接错误（回退弹窗展示）。
  const connectionProfile = useAppStore((s) => s.workspace.connectionProfiles[0]);
  const selectedSerialHandle = useAppStore((s) => s.selectedSerialHandle);
  const setConnectError = useAppStore((s) => s.setConnectError);
  const settingsOpen = useAppStore((s) => s.settingsModalOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsModalOpen);
  const openConnectionSettings = (): void => {
    void loadConnectionSettingsModalModule();
    // 表单注册、zod resolver 与 Modal 首次提交放到下一任务；点击事件只登记用户意图。
    scheduleAfterInput(() => setConnectionModalOpen(true));
  };
  const openSettings = (): void => {
    if (showPerformanceSettings) requestPerformanceSettings?.();
    void loadSettingsDrawerModule();
    scheduleAfterInput(() => setSettingsOpen(true));
  };

  return {
    setActiveSheetId,
    allSheetMeta,
    activeSheetId,
    settingsOpen,
    setSettingsOpen,
    setConnectionState,
    connectionState,
    selectedSerialHandle,
    setConnectError,
    setConnectionModalOpen,
    connectionProfile,
    openConnectionSettings,
    openSettings,
  };
}
