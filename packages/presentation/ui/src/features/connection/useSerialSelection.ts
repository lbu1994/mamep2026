import { type SerialPortOption } from "@mamep2026/platform-api";
import type { useConnectionState, useConnectionProfile } from "./useConnectionForm";

export function useSerialSelection(
  connectionStateModel: ReturnType<typeof useConnectionState>,
  connectionProfileModel: ReturnType<typeof useConnectionProfile>,
) {
  const { host, setEnumerating, setPortOptions, setConnectError, setSerialSelection, t } =
    connectionStateModel;
  const { supportsRtu, protocol, serialBlocked } = connectionProfileModel;
  const enumeratePorts = async (): Promise<SerialPortOption[]> => {
    if (host == null || !supportsRtu || protocol !== "rtu" || serialBlocked) return [];
    setEnumerating(true);
    try {
      const result = await host.enumerateSerialPorts();
      if (result.ok) {
        setPortOptions(result.value);
        setConnectError(null);
        return result.value;
      }
      return [];
    } finally {
      setEnumerating(false);
    }
  };

  const selectPort = async (portId?: string | null): Promise<void> => {
    if (host == null || !supportsRtu || protocol !== "rtu" || serialBlocked) return;
    const result = await host.selectSerialPort(portId ?? null);
    if (result.ok && result.value !== null) {
      setSerialSelection(result.value, portId ?? null);
      setConnectError(null);
    } else if (result.ok) {
      // 用户取消/未选择：清空当前选择。
      setSerialSelection(null, null);
    } else {
      setConnectError(`${t(result.error.userMessageKey)} (${result.error.technicalMessage})`);
    }
  };

  return { enumeratePorts, selectPort };
}
