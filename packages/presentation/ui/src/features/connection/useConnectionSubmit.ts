import { type RtuConnectionProfile, type TcpConnectionProfile } from "@mamep2026/domain";
import { getConnectionSupportError } from "./connection-support";
import { runConnect } from "./connection-actions";
import { toProfile } from "./connection-settings-model";
import type { useConnectionState, useConnectionProfile } from "./useConnectionForm";

export function useConnectionSubmit(
  connectionProfileModel: ReturnType<typeof useConnectionProfile>,
  connectionStateModel: ReturnType<typeof useConnectionState>,
) {
  const {
    handleSubmit,
    tcpBase,
    profile,
    serialBlocked,
    isMock,
    supportsSerial,
    isEnumerated,
    sheetProtocol,
  } = connectionProfileModel;
  const {
    host,
    pluginsReady,
    selectedHandle,
    setConnectError,
    t,
    setConnecting,
    setOpen,
    setDisconnecting,
  } = connectionStateModel;
  const onSubmit = handleSubmit(async (values) => {
    if (host === null || host === undefined || !pluginsReady) return;
    const error = getConnectionSupportError(
      host,
      toProfile(values, values.protocol === "tcp" ? tcpBase : profile),
    );
    if (error !== null || serialBlocked) return;
    // 需要选口（仅 RTU）：浏览器 picker（supportsSerial）或 enumerated 下拉（VSCode/Electron）均须先选。
    if (
      values.protocol !== "tcp" &&
      !isMock &&
      selectedHandle === null &&
      (supportsSerial || isEnumerated)
    ) {
      setConnectError(t("connection.selectDeviceFirst"));
      return;
    }
    setConnectError(null);
    setConnecting(true);
    try {
      const result = await runConnect(host, {
        protocol: values.protocol,
        profile:
          values.protocol === "tcp"
            ? (toProfile(values, tcpBase) as TcpConnectionProfile)
            : (toProfile(values, profile) as RtuConnectionProfile),
        sheetProtocol,
        handle: selectedHandle,
        isMock,
      });
      if (result.ok) {
        setOpen(false);
      } else {
        setConnectError(`${t(result.error.userMessageKey)} (${result.error.technicalMessage})`);
      }
    } finally {
      setConnecting(false);
    }
  });

  const onDisconnect = async (): Promise<void> => {
    if (host === null || host === undefined) return;
    setConnectError(null);
    setDisconnecting(true);
    try {
      const result = await host.disconnect();
      if (!result.ok) {
        setConnectError(`${t(result.error.userMessageKey)} (${result.error.technicalMessage})`);
      }
    } finally {
      setDisconnecting(false);
    }
  };

  return { onDisconnect, onSubmit };
}
