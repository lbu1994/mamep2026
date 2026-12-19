import { useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { createDefaultRtuProfile, createDefaultTcpProfile } from "@mamep2026/domain";
import { serialParameterSupport, type SerialPortOption } from "@mamep2026/platform-api";
import { getConnectionSupportError } from "./connection-support";
import { useAppStore } from "../../state/app-store";
import { usePluginContributions } from "../plugin/use-contributions";
import { protocolForSheetType, type TableTypeContribution } from "../plugin/plugin-registries";
import {
  profileToValues,
  settingsSchema,
  toProfile,
  type ConnectionSettingsValues,
} from "./connection-settings-model";
import { useSerialSelection } from "./useSerialSelection";
import { useConnectionSubmit } from "./useConnectionSubmit";

export function useConnectionState() {
  const { t } = useTranslation();
  const hostErrorId = useId();
  const open = useAppStore((s) => s.connectionModalOpen);
  const setOpen = useAppStore((s) => s.setConnectionModalOpen);
  const setConnectionSettings = useAppStore((s) => s.setConnectionSettings);
  const host = useAppStore((s) => s.host);
  const storedProfile = useAppStore((s) => s.workspace.connectionProfiles[0]);
  const activeSheetType = useAppStore(
    (s) =>
      s.workspace.sheets.find((sheet) => sheet.sheetId === s.workspace.activeSheetId)?.type ??
      "holding-register",
  );
  const connectionState = useAppStore((s) => s.connectionState);
  // 会话内已选串口 / 端口 ID / 连接错误（Header Connect 直连：提升到 store 供 Header 判定/回退展示）。
  const selectedHandle = useAppStore((s) => s.selectedSerialHandle);
  const selectedPortId = useAppStore((s) => s.selectedSerialPortId);
  const connectError = useAppStore((s) => s.connectError);
  const setSerialSelection = useAppStore((s) => s.setSerialSelection);
  const setConnectError = useAppStore((s) => s.setConnectError);
  const pluginsReady = useAppStore((s) => s.pluginsReady);
  // 已连接判定语义与顶栏 connection-cluster 一致（仅 connected 视为已连接）。
  const connected = connectionState === "connected";
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  // enumerated 模式（Electron）：端口下拉框状态。
  const [portOptions, setPortOptions] = useState<SerialPortOption[]>([]);
  const [enumerating, setEnumerating] = useState(false);

  return {
    t,
    host,
    enumerating,
    selectedPortId,
    portOptions,
    selectedHandle,
    hostErrorId,
    open,
    setOpen,
    setConnectionSettings,
    setConnectError,
    connected,
    connecting,
    disconnecting,
    pluginsReady,
    connectionState,
    connectError,
    storedProfile,
    activeSheetType,
    setEnumerating,
    setPortOptions,
    setSerialSelection,
    setConnecting,
    setDisconnecting,
  };
}

export function useConnectionProfile(connectionStateModel: ReturnType<typeof useConnectionState>) {
  const { storedProfile, host, open, activeSheetType } = connectionStateModel;

  // 持久化的首个 profile（RTU 或 TCP）：作为对应协议表单的基础值。
  const profile = useMemo(
    () =>
      storedProfile !== undefined && storedProfile.protocol === "rtu"
        ? storedProfile
        : createDefaultRtuProfile(),
    [storedProfile],
  );
  const tcpBase = useMemo(
    () =>
      storedProfile !== undefined && storedProfile.protocol === "tcp"
        ? storedProfile
        : createDefaultTcpProfile(),
    [storedProfile],
  );
  const supportsTcp = host?.capabilities.modbusTcp ?? false;
  const supportsRtu = host?.capabilities.modbusRtu ?? true;
  // Preserve stored values even when the current platform cannot use them.
  const defaultProfile = storedProfile ?? (supportsRtu ? profile : tcpBase);
  const defaultValues = useMemo(() => profileToValues(defaultProfile), [defaultProfile]);
  // The initial open already has these values through useForm. Subsequent opens reset edits.
  const initialOpenDefaults = useRef(open ? defaultValues : null);
  const { control, handleSubmit, reset, getValues } = useForm<ConnectionSettingsValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues,
  });
  const values = useWatch({ control });
  const protocol = values.protocol ?? defaultProfile.protocol;
  const serialSupport = serialParameterSupport[host?.platform ?? "browser"];
  const currentValues = { ...defaultValues, ...values };
  const supportError =
    host == null
      ? null
      : getConnectionSupportError(
          host,
          toProfile(currentValues, protocol === "tcp" ? tcpBase : profile),
        );

  const supportsSerial = host?.supportsWebSerial() ?? false;
  const isMock = host?.isMockMode ?? false;
  const serialPorts = host?.capabilities.serialPorts ?? "unsupported";
  const isEnumerated = serialPorts === "enumerated";
  // 浏览器兼容性（PRD §8.3 / §15.7）：检测失败时明确提示替代方案并禁用 CONNECT，
  // 禁止执行不可用的串口操作，但工作区仍可查看。
  const compat = host?.browserCompatibility ?? null;
  // 串口缺失只影响 RTU：平台仅支持 TCP 时（Android）不得因此禁用 CONNECT。
  const serialBlocked = !isMock && !supportsSerial && !isEnumerated && protocol === "rtu";

  // Android 串口连接使用活动表协议；桌面和浏览器在发起表请求时选择协议。
  const tableTypeContributions = usePluginContributions<TableTypeContribution>(host, "tableTypes");
  const sheetProtocol = protocolForSheetType(
    activeSheetType,
    tableTypeContributions,
    host?.capabilities.protocolExtensions ?? [],
  );

  /** enumerated：枚举可用串口（打开弹窗 / 点击刷新时调用）；返回端口列表（供配置自动匹配）。 */
  const resetOnOpen = () => {
    // 每次打开：恢复上次持久化的连接设置（含端口参数/协议）；串口/端口选择保持待选。
    // 注意：不在弹窗打开时自动枚举——navigator.serial.requestPort() 必须在用户
    // 手势（点击下拉框/刷新按钮）中调用，否则抛 SecurityError（刷不出串口）。
    // 注意：此处不清 connectError——Header 直连失败会先写 error 再打开弹窗，
    // 清空会丢失回退展示；错误在关闭时清（下次正常打开时已是干净态）。
    if (initialOpenDefaults.current !== defaultValues) reset(defaultValues);
    initialOpenDefaults.current = null;
  };
  return {
    compat,
    isMock,
    serialBlocked,
    control,
    supportsRtu,
    supportsTcp,
    supportError,
    isEnumerated,
    serialSupport,
    protocol,
    resetOnOpen,
    getValues,
    handleSubmit,
    tcpBase,
    profile,
    supportsSerial,
    sheetProtocol,
  };
}

export function useConnectionForm() {
  const connectionStateModel = useConnectionState();
  const connectionProfileModel = useConnectionProfile(connectionStateModel);
  const serialSelectionModel = useSerialSelection(connectionStateModel, connectionProfileModel);
  const connectionSubmitModel = useConnectionSubmit(connectionProfileModel, connectionStateModel);
  return {
    connectionProfileModel,
    connectionStateModel,
    serialSelectionModel,
    connectionSubmitModel,
  };
}
