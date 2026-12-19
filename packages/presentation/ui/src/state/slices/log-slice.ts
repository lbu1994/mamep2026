import type { AppStoreState, StoreSetter } from "../app-store-types";

export function createLogSlice(set: StoreSetter) {
  return {
    appendMessage: (message) =>
      set((state) => {
        const messages = [...state.messages, message];
        return {
          messages: messages.length > 2000 ? messages.slice(messages.length - 2000) : messages,
        };
      }),
    appendCommLog: (entry) =>
      set((state) => {
        const commLog = [...state.commLog, entry];
        return {
          commLog: commLog.length > 10000 ? commLog.slice(commLog.length - 10000) : commLog,
        };
      }),
    clearMessages: () => set({ messages: [] }),
    clearCommLog: () => set({ commLog: [] }),
    setNotes: (notes) =>
      set((state) => ({
        workspace: { ...state.workspace, notes, updatedAt: Date.now() },
      })),
  } satisfies Partial<AppStoreState>;
}
