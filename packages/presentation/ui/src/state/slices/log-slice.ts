import type { AppStoreState, StoreSetter } from "../app-store-types";

export function createLogSlice(set: StoreSetter) {
  return {
    appendMessage: (message) =>
      set((state) => {
        const messages = [...state.messages, message];
        const evicted = messages.length > 2000 ? messages[0] : undefined;
        return {
          messages: evicted ? messages.slice(1) : messages,
          // 消息达到容量上限后，数组长度不再变化。跟踪最后一条未读错误，随原消息淘汰。
          unreadPanelError: message.level === "error" ? message
            : evicted === state.unreadPanelError ? null : state.unreadPanelError,
        };
      }),
    appendCommLog: (entry) =>
      set((state) => {
        if (entry.source === "trace" && entry.traceId) {
          const profile = state.workspace.sheets.flatMap((sheet) => sheet.traceProfiles ?? [])
            .find((p) => p.id === entry.traceId);
          if (!profile || profile.log === "off" || (profile.log === "errors" && entry.status === "success")) return state;
          entry = { ...entry, traceName: profile.name };
        }
        const commLog = [...state.commLog, entry];
        return {
          commLog: commLog.length > 10000 ? commLog.slice(commLog.length - 10000) : commLog,
        };
      }),
    clearMessages: () => set({ messages: [], unreadPanelError: null }),
    markPanelErrorsRead: () => set({ unreadPanelError: null }),
    setCommLogAutoScroll: (commLogAutoScroll) => set({ commLogAutoScroll }),
    clearCommLog: () => set({ commLog: [] }),
    setNotes: (notes) =>
      set((state) => ({
        workspace: { ...state.workspace, notes, updatedAt: Date.now() },
      })),
  } satisfies Partial<AppStoreState>;
}
