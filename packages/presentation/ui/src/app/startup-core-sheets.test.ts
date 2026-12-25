import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyWorkspace,
  createRegisterSheet,
} from "@mamep2026/domain";
import { useAppStore } from "../state/app-store";
import { initI18n } from "../i18n";

beforeEach(() => {
  initI18n();
  useAppStore.getState().setWorkspace(createEmptyWorkspace());
  useAppStore.setState({ loaded: false });
});

describe("startup core sheets", () => {
  it("completes first startup with one holding table in one notification and no history", () => {
    const before = useAppStore.getState();
    const updates: boolean[] = [];
    const unsubscribe = useAppStore.subscribe((state) => {
      updates.push(state.loaded);
      expect(state.workspace).toBe(before.workspace);
    });
    before.setLoaded();
    unsubscribe();
    const after = useAppStore.getState();
    expect(updates).toEqual([true]);
    expect(after.workspace.sheets.map((sheet) => sheet.name)).toEqual([
      "HOLDING REGISTERS 1",
    ]);
    expect(after.workspace.sheets[0]).toBe(before.workspace.sheets[0]);
    expect(after.workspace.activeSheetId).toBe(before.workspace.activeSheetId);
    expect(after.undoStack).toEqual([]);
    expect(after.redoStack).toEqual([]);
    for (const sheet of after.workspace.sheets) {
      expect(sheet.rows).toHaveLength(5);
      expect(
        sheet.rows.every((row) => !row.pollingEnabled),
      ).toBe(true);
    }
    expect(after.connectionState).toBe("disconnected");
  });

  it("retains closed core sheets and plugin data without filling missing types", () => {
    const base = createEmptyWorkspace();
    const closed = {
      ...createRegisterSheet("COILS Sheet 8", 7, "coil"),
      open: false,
    };
    const plugin = createRegisterSheet(
      "INPUT REGISTERS Sheet 4",
      12,
      "vendor:registers",
    );
    const workspace = {
      ...base,
      sheets: [...base.sheets, closed, plugin],
      activeSheetId: plugin.sheetId,
      sheetNameCounters: {
        "holding-register": 2,
        coil: 9,
        "input-register": 4,
      },
    };
    const store = useAppStore.getState();
    store.setWorkspace(workspace);
    store.setLoaded();
    const result = useAppStore.getState().workspace;
    expect(result.sheets).toEqual(workspace.sheets);
    expect(result.sheets[1]).toBe(closed);
    expect(result.sheets[2]).toBe(plugin);
    expect(result.activeSheetId).toBe(plugin.sheetId);
    expect(result.sheetNameCounters?.coil).toBe(9);
  });

  it("does not read existing rows when loading the workspace", () => {
    const workspace = createEmptyWorkspace();
    const first = workspace.sheets[0];
    if (first === undefined) throw new Error("Missing sheet.");
    Object.defineProperty(first, "rows", {
      get() {
        throw new Error("Startup must not traverse existing rows.");
      },
    });
    const store = useAppStore.getState();
    store.setWorkspace(workspace);
    store.setLoaded();
    expect(useAppStore.getState().workspace.sheets[0]).toBe(first);
  });

  it("reuses a complete workspace and does not duplicate tables on repeated startup", () => {
    const store = useAppStore.getState();
    store.setLoaded();
    const complete = useAppStore.getState().workspace;
    store.setWorkspace(complete);
    useAppStore.setState({ loaded: false });
    store.setLoaded();
    expect(useAppStore.getState().workspace).toBe(complete);
    store.setLoaded();
    expect(useAppStore.getState().workspace).toBe(complete);
  });

  it("keeps a restored workspace empty with no selection", () => {
    const store = useAppStore.getState();
    store.setWorkspace({ ...createEmptyWorkspace(), sheets: [], activeSheetId: null });
    store.setLoaded();
    const { workspace, activeSheetId } = useAppStore.getState();
    expect(workspace.sheets).toEqual([]);
    expect(workspace.activeSheetId).toBeNull();
    expect(activeSheetId).toBeNull();
  });
});
