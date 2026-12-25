import { beforeEach, describe, expect, it } from "vitest";
import {
  CORE_TABLE_TYPES,
  createEmptyWorkspace,
  createRegisterSheet,
  type RegisterSheet,
} from "@mamep2026/domain";
import { useAppStore } from "./app-store";
import { initI18n } from "../i18n";

beforeEach(() => {
  initI18n();
  useAppStore.getState().setWorkspace(createEmptyWorkspace());
});

function loadSheets(sheets: RegisterSheet[], active = sheets[0]): void {
  useAppStore.getState().setWorkspace({
    ...createEmptyWorkspace(),
    sheets,
    activeSheetId: active?.sheetId ?? null,
  });
}

describe("core sheet removal history", () => {
  it.each(CORE_TABLE_TYPES)(
    "removes the last $id sheet and restores the complete original in one step",
    ({ id }) => {
      const other = createRegisterSheet("Other", 0, "vendor:registers");
      const source = createRegisterSheet("Custom", 1, id);
      const row = source.rows[0];
      if (row === undefined) throw new Error("Missing default row.");
      const original: RegisterSheet = {
        ...source,
        open: false,
        registerRadix: "hex",
        slaveAddress: 7,
        columnWidths: { name: 240 },
        columnOrder: ["data", "name"],
        addressTransform: {
          transformId: "vendor:offset",
          enabled: true,
        },
        writeVerify: { mode: "delayed", delayMs: 200 },
        rows: [{ ...row, name: "Motor", cellText: "12", pollingEnabled: true }],
      };
      const tail = createRegisterSheet("Tail", 2, "vendor:other");
      loadSheets([other, original, tail], other);
      const store = useAppStore.getState();
      const changes: number[] = [];
      const unsubscribe = useAppStore.subscribe((state) =>
        changes.push(state.undoStack.length),
      );
      store.deleteSheet(original.sheetId);
      unsubscribe();
      expect(changes).toEqual([1]);
      const deleted = useAppStore.getState();
      expect(deleted.workspace.sheets).toEqual([other, tail]);
      expect(deleted.activeSheetId).toBe(other.sheetId);
      expect(deleted.workspace.activeSheetId).toBe(other.sheetId);
      expect(deleted.workspace.sheetNameCounters).toEqual(store.workspace.sheetNameCounters);

      for (let cycle = 0; cycle < 3; cycle += 1) {
        store.undo();
        const restored = useAppStore.getState();
        expect(restored.workspace.sheets).toEqual([other, original, tail]);
        expect(restored.activeSheetId).toBe(other.sheetId);
        expect(restored.workspace.activeSheetId).toBe(other.sheetId);
        expect(restored.undoStack).toHaveLength(0);
        expect(restored.redoStack).toHaveLength(1);
        store.redo();
        expect(useAppStore.getState().workspace.sheets).toEqual(
          deleted.workspace.sheets,
        );
        expect(useAppStore.getState().workspace.sheetNameCounters).toEqual(
          deleted.workspace.sheetNameCounters,
        );
        expect(useAppStore.getState().workspace.activeSheetId).toBe(
          other.sheetId,
        );
        expect(useAppStore.getState().activeSheetId).toBe(other.sheetId);
      }
    },
  );

  it.each(CORE_TABLE_TYPES)(
    "leaves closed $id sheets untouched",
    ({ id }) => {
      const first = createRegisterSheet("First", 0, id);
      const closed = { ...createRegisterSheet("Closed", 1, id), open: false };
      const other = createRegisterSheet("Other", 2, "vendor:registers");
      loadSheets([first, closed, other], other);
      const store = useAppStore.getState();
      store.deleteSheet(first.sheetId);
      expect(useAppStore.getState().workspace.sheets).toEqual([closed, other]);
      expect(useAppStore.getState().activeSheetId).toBe(other.sheetId);
      store.undo();
      expect(useAppStore.getState().workspace.sheets).toEqual([
        first,
        closed,
        other,
      ]);
      store.redo();
      expect(useAppStore.getState().workspace.sheets).toEqual([closed, other]);
    },
  );

  it("allows deletion of the last plugin table even when no other table remains", () => {
    const plugin = createRegisterSheet("Plugin", 0, "vendor:registers");
    const holding = createRegisterSheet("Holding", 1);
    loadSheets([plugin, holding]);
    const store = useAppStore.getState();
    store.deleteSheet(plugin.sheetId);
    expect(useAppStore.getState().workspace.sheets).toEqual([holding]);
    loadSheets([plugin]);
    store.deleteSheet(plugin.sheetId);
    expect(useAppStore.getState().workspace.sheets).toEqual([]);
    expect(useAppStore.getState().activeSheetId).toBeNull();
    store.undo();
    expect(useAppStore.getState().workspace.sheets).toEqual([plugin]);
    store.redo();
    expect(useAppStore.getState().workspace.sheets).toEqual([]);
  });

  it("leaves the type empty when undoing its first sheet", () => {
    const store = useAppStore.getState();
    store.addSheet("coil");
    const created = useAppStore.getState().workspace.sheets;
    store.undo();
    const undone = useAppStore.getState().workspace.sheets;
    expect(undone).toEqual([created[0]]);
    store.redo();
    expect(useAppStore.getState().workspace.sheets).toEqual(created);
    store.undo();
    expect(useAppStore.getState().workspace.sheets).toEqual(undone);
  });

  it("deletes without allocating a name even if the counter is exhausted", () => {
    const store = useAppStore.getState();
    store.setWorkspace({
      ...store.workspace,
      sheetNameCounters: { "holding-register": Number.MAX_SAFE_INTEGER },
    });
    const before = useAppStore.getState();
    const first = before.workspace.sheets[0];
    if (first === undefined) throw new Error("Missing sheet.");
    store.deleteSheet(first.sheetId);
    expect(useAppStore.getState().workspace.sheets).toEqual([]);
    store.undo();
    expect(useAppStore.getState().workspace).toMatchObject({
      sheets: [first],
      sheetNameCounters: before.workspace.sheetNameCounters,
    });
  });
});
