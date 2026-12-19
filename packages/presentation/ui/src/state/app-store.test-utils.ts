import { createEmptyWorkspace, type SheetId } from "@mamep2026/domain";
import { useAppStore } from "./app-store";

export function sheetNames(): string[] {
  return useAppStore.getState().workspace.sheets.map((s) => s.name);
}

export function firstSheetId(): SheetId {
  const sheet = useAppStore.getState().workspace.sheets[0];
  if (sheet === undefined) throw new Error("missing sheet");
  return sheet.sheetId;
}

/** 清空所有表的行：默认表现在自带 defaultRowCount 行，行操作用例需在受控状态下验证。 */
export function clearAllSheetRows(): void {
  useAppStore.setState((state) => ({
    workspace: {
      ...state.workspace,
      sheets: state.workspace.sheets.map((sheet) => ({
        ...sheet,
        rows: [],
      })),
      updatedAt: Date.now(),
    },
  }));
}

export function resetWorkspace() {
  useAppStore.setState({
    workspace: createEmptyWorkspace(),
    loaded: true,
    connectionState: "disconnected",
    activeSheetId: null,
    pendingDeleteSheetId: null,
    workspaceImportDraft: null,
    pollingOutcomes: {},
  });
}
