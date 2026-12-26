import { protectTraces } from "../../features/trace/studio/protection";
import { popRedo, popUndo } from "@mamep2026/register-table";
import type { AppStoreState, StoreSetter, StoreReader } from "../app-store-types";
import {
  applySheetSnapshotToWorkspace,
  removeSheetFromWorkspace,
  restoreRemovedSheet,
  reorderSheetsInWorkspace,
} from "../helpers/workspace-snapshot";

export function createHistorySlice(set: StoreSetter, get: StoreReader) {
  return {
    undo: () => {
      const state = get();
      const popped = popUndo({
        undoStack: state.undoStack,
        redoStack: state.redoStack,
      });
      if (popped.entry === null) return;
      let entry = popped.entry;
      let workspace = state.workspace;
      let activeSheetId = state.activeSheetId;
      if (entry.kind === "sheet") {
        const { sheetId, before } = entry;
        if (before === null) {
          if (protectTraces(sheetId, () => get().undo())) return;
          // 编辑前表不存在（新增/复制表）：撤销 = 删除该表。
          const removed = removeSheetFromWorkspace(workspace, sheetId, entry.removal);
          entry = { ...entry, removal: removed.removal };
          workspace = removed.workspace;
          activeSheetId = removed.activeSheetId;
        } else if (entry.removal !== undefined) {
          const restored = restoreRemovedSheet(workspace, entry.removal);
          workspace = restored.workspace;
          activeSheetId = restored.activeSheetId;
        } else {
          const applied = applySheetSnapshotToWorkspace(
            workspace,
            sheetId,
            before,
            get().dataTypeResolver,
          );
          workspace = applied.workspace;
          activeSheetId = applied.activeSheetId;
        }
      } else {
        // 表顺序重排：恢复到编辑前顺序（activeSheetId 不变，表均存在）。
        workspace = reorderSheetsInWorkspace(workspace, entry.before);
      }
      set({
        workspace,
        activeSheetId,
        undoStack: popped.state.undoStack,
        // 撤销后该条目可重做（进入重做栈）。
        redoStack: [...popped.state.redoStack, entry],
      });
    },
    redo: () => {
      const state = get();
      const popped = popRedo({
        undoStack: state.undoStack,
        redoStack: state.redoStack,
      });
      if (popped.entry === null) return;
      let entry = popped.entry;
      let workspace = state.workspace;
      let activeSheetId = state.activeSheetId;
      if (entry.kind === "sheet") {
        const { sheetId, after } = entry;
        if (after === null) {
          if (protectTraces(sheetId, () => get().redo())) return;
          // 编辑后表不存在（删除表）：重做 = 再次删除。
          const removed = removeSheetFromWorkspace(workspace, sheetId, entry.removal);
          entry = { ...entry, removal: removed.removal };
          workspace = removed.workspace;
          activeSheetId = removed.activeSheetId;
        } else if (entry.removal !== undefined) {
          const restored = restoreRemovedSheet(workspace, entry.removal);
          workspace = restored.workspace;
          activeSheetId = restored.activeSheetId;
        } else {
          const applied = applySheetSnapshotToWorkspace(
            workspace,
            sheetId,
            after,
            get().dataTypeResolver,
          );
          workspace = applied.workspace;
          activeSheetId = applied.activeSheetId;
        }
      } else {
        workspace = reorderSheetsInWorkspace(workspace, entry.after);
      }
      set({
        workspace,
        activeSheetId,
        // 重做后该条目回到撤销栈。
        undoStack: [...popped.state.undoStack, entry],
        redoStack: popped.state.redoStack,
      });
    },
  } satisfies Partial<AppStoreState>;
}
