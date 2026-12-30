import { useRef } from "react";
import { protocolForSheetType } from "../../features/plugin/plugin-registries";
import type { RtuConnectionProfile, TcpConnectionProfile } from "@mamep2026/domain";
import { createDefaultRtuProfile } from "@mamep2026/domain";
import { connectionButtonSpec } from "../../features/connection/connection-button";
import { useAppStore } from "../../state/app-store";
import { canDirectConnect, runConnect } from "../../features/connection/connection-actions";
import type { useToolPages } from "./useToolPages";
import type { useWorkspaceSelection } from "./useWorkspaceSelection";
import type { useSheetGroups } from "./useSheetGroups";

export function useConnectionActions(
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
  toolPagesModel: ReturnType<typeof useToolPages>,
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
) {
  const {
    connectionState,
    selectedSerialHandle,
    setConnectError,
    setConnectionModalOpen,
    connectionProfile,
    openConnectionSettings,
  } = workspaceSelectionModel;
  const { t, host } = toolPagesModel;
  const { currentSheet, tableTypeContributions } = sheetGroupsModel;
  const connected = connectionState === "connected";
  // 连接状态规格：视觉只显示状态；action 仅用于可访问名称、标题和展示数据属性。
  const connSpec = connectionButtonSpec(connectionState);
  const headerStateLabel = t(connSpec.stateLabelKey, { context: "topbar" });
  const connectionActionLabel = connSpec.action === null ? null : t(connSpec.action.labelKey);
  const connectionControlLabel =
    connectionActionLabel === null
      ? headerStateLabel
      : `${headerStateLabel} · ${connectionActionLabel}`;

  const liveConnection = connected ? host?.getCommProperties() : undefined;
  const protocol = liveConnection?.protocol ?? connectionProfile?.protocol ?? "rtu";
  const configuredTarget =
    connectionProfile?.protocol === "tcp"
      ? `${connectionProfile.host}:${connectionProfile.port}`
      : selectedSerialHandle?.label || connectionProfile?.recentPortHint;
  const portLabel = liveConnection?.portLabel || configuredTarget;
  const target = host?.isMockMode
    ? t("topbar.mockDevice")
    : portLabel === "USB unknown:unknown"
      ? t("connection.serialDevice")
      : portLabel;
  const deviceName = target || t("connection.noDeviceSelected");

  // Android 串口直连与连接设置弹窗使用同一个表协议。
  const directSheetProtocol = protocolForSheetType(
    currentSheet?.type ?? "holding-register",
    tableTypeContributions,
    host?.capabilities.protocolExtensions ?? [],
  );
  // Header 直连防重复触发（发起即置位，落定清位；与连接忙态守卫配合）。
  const directConnectingRef = useRef(false);

  /** Header 直连：与弹窗 onSubmit 同路径执行；失败回退弹窗展示错误（决策 4/5）。 */
  const directConnect = async (
    profile: RtuConnectionProfile | TcpConnectionProfile,
  ): Promise<void> => {
    if (
      host === null ||
      host === undefined ||
      !useAppStore.getState().pluginsReady ||
      directConnectingRef.current
    ) {
      return;
    }
    directConnectingRef.current = true;
    try {
      const result = await runConnect(host, {
        protocol: profile.protocol,
        profile,
        sheetProtocol: directSheetProtocol,
        handle: selectedSerialHandle,
        isMock: host.isMockMode,
      });
      if (!result.ok) {
        setConnectError(`${t(result.error.userMessageKey)} (${result.error.technicalMessage})`);
        setConnectionModalOpen(true);
      }
    } finally {
      directConnectingRef.current = false;
    }
  };

  const handleConnectToggle = (): void => {
    if (connected) {
      void host?.disconnect();
      return;
    }
    if (host === null || host === undefined || !useAppStore.getState().pluginsReady) {
      return;
    }
    // 忙态（连接中/断开中/选择设备/重连等）不重复发起；failed/interrupted 不守 → 作为重连入口。
    if (
      connectionState === "selecting-device" ||
      connectionState === "connecting" ||
      connectionState === "disconnecting" ||
      connectionState === "reconnecting" ||
      connectionState === "reconnect-waiting"
    ) {
      return;
    }
    const profile = connectionProfile ?? createDefaultRtuProfile();
    // 关键字段已就绪（RTU 已选 Port / TCP 已填 IP）→ 直连；否则回退弹窗引导填写。
    if (canDirectConnect(host, profile, selectedSerialHandle)) {
      void directConnect(profile);
    } else {
      openConnectionSettings();
    }
  };

  return {
    deviceName,
    protocolLabel: protocol.toUpperCase(),
    connectionActionLabel,
    handleConnectToggle,
    connectionControlLabel,
    connSpec,
    headerStateLabel,
  };
}
