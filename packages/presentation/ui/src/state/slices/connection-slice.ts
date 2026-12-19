import { createDefaultRtuProfile, createDefaultTcpProfile } from "@mamep2026/domain";
import type { PersistedConnectionSettings } from "../../features/connection/connection-settings-model";
import { ensureCoreSheets } from "../../features/sheet/sheet-naming";
import type { AppStoreState, StoreSetter } from "../app-store-types";

/**
 * 连接设置来自 `InputNumber` 等控件，提交前仍需做运行时边界校验。
 * 这里用轻量类型守卫替代 zod，避免仅因 store 的防御性校验把完整校验器带入首屏。
 */
function isPersistedConnectionSettings(value: PersistedConnectionSettings): boolean {
  if (value.protocol !== "rtu" && value.protocol !== "tcp") return false;
  const baseValid =
    Number.isInteger(value.retryCount) &&
    value.retryCount >= 0 &&
    value.retryCount <= 10 &&
    Number.isInteger(value.requestTimeoutMs);
  if (!baseValid) return false;
  if (value.protocol === "tcp") {
    return (
      typeof value.host === "string" &&
      value.host.length > 0 &&
      Number.isInteger(value.port) &&
      value.port >= 1 &&
      value.port <= 65535 &&
      Number.isInteger(value.unitId) &&
      value.unitId >= 0 &&
      value.unitId <= 255 &&
      value.requestTimeoutMs >= 50 &&
      value.requestTimeoutMs <= 60000 &&
      typeof value.autoReconnect === "boolean"
    );
  }
  return (
    Number.isInteger(value.baudRate) &&
    value.baudRate > 0 &&
    (value.dataBits === 7 || value.dataBits === 8) &&
    (value.stopBits === 1 || value.stopBits === 2) &&
    (value.parity === "none" || value.parity === "even" || value.parity === "odd") &&
    (value.flowControl === "off" || value.flowControl === "rts-cts") &&
    value.requestTimeoutMs >= 5 &&
    value.requestTimeoutMs <= 1000
  );
}

export function createConnectionSlice(set: StoreSetter) {
  return {
    setLoaded: () =>
      set((state) => ({
        workspace: ensureCoreSheets(state.workspace),
        loaded: true,
      })),
    setConnectionState: (connectionState) =>
      set((state) => ({
        connectionState,
        rowReadCompletions:
          connectionState === state.connectionState ? state.rowReadCompletions : {},
      })),
    setConnectionModalOpen: (connectionModalOpen) => set({ connectionModalOpen }),
    setSerialSelection: (selectedSerialHandle, selectedSerialPortId) =>
      set({ selectedSerialHandle, selectedSerialPortId }),
    setConnectError: (connectError) => set({ connectError }),
  } satisfies Partial<AppStoreState>;
}

export function createSettingsSlice(set: StoreSetter) {
  return {
    setThemeConfig: (themeConfig) => set({ themeConfig }),
    setLanguage: (language) =>
      set((state) => ({
        workspace: {
          ...state.workspace,
          preferences: { ...state.workspace.preferences, language },
          updatedAt: Date.now(),
        },
      })),
    setConnectionSettings: (settings) =>
      set((state) => {
        const current = state.workspace.connectionProfiles[0];
        if (current === undefined) return {};
        // 防御性校验：InputNumber 临时越界（如输入 999）时拒绝写入，避免污染持久化数据。
        if (!isPersistedConnectionSettings(settings)) return {};
        const next = settings;
        // 按协议重建 profile（保留 id）：切换协议时从默认值 + 持久化子集构建。
        const merged =
          next.protocol === "rtu"
            ? { ...createDefaultRtuProfile(), ...next, id: current.id }
            : { ...createDefaultTcpProfile(), ...next, id: current.id };
        const connectionProfiles = [merged, ...state.workspace.connectionProfiles.slice(1)];
        return {
          workspace: {
            ...state.workspace,
            connectionProfiles,
            updatedAt: Date.now(),
          },
        };
      }),
  } satisfies Partial<AppStoreState>;
}
