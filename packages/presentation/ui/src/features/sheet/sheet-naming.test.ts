import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyWorkspace,
  createRegisterSheet,
  type SheetId,
} from "@mamep2026/domain";
import { parseWorkspace, serializeWorkspace } from "@mamep2026/workspace";
import { useAppStore } from "../../state/app-store";
import { initI18n } from "../../i18n";
import { createNamedWorkspace } from "./sheet-naming";

function names(): string[] {
  return useAppStore.getState().workspace.sheets.map((sheet) => sheet.name);
}

function activeId(): SheetId {
  const state = useAppStore.getState();
  const id = state.activeSheetId ?? state.workspace.activeSheetId;
  if (id === null) throw new Error("Missing active sheet.");
  return id;
}

beforeEach(() => {
  initI18n();
  useAppStore.getState().setWorkspace(createNamedWorkspace());
});

describe("default sheet names", () => {
  it("uses the same initial name in UI and host-created workspaces", () => {
    const hostWorkspace = createEmptyWorkspace();
    expect(names()).toEqual(["HOLDING REGISTERS 1"]);
    expect(hostWorkspace.sheets[0]?.name).toBe(names()[0]);
    expect(hostWorkspace.sheetNameCounters).toEqual({ "holding-register": 2 });
  });

  it("numbers each core type independently and always uses English", () => {
    initI18n("zh-CN");
    const store = useAppStore.getState();
    store.addSheet("coil");
    store.addSheet("input-register");
    store.addSheet("discrete-input");
    store.addSheet("coil");
    store.addSheet();
    expect(names()).toEqual([
      "HOLDING REGISTERS 1",
      "COILS 1",
      "INPUT REGISTERS 1",
      "DISCRETE INPUTS 1",
      "COILS 2",
      "HOLDING REGISTERS 2",
    ]);
  });

  it("preserves counters after rename, delete, save and reload", () => {
    const store = useAppStore.getState();
    store.addSheet("coil");
    store.renameSheet(activeId(), "Motor");
    store.addSheet("coil");
    store.deleteSheet(activeId());
    const parsed = parseWorkspace(
      JSON.parse(serializeWorkspace(useAppStore.getState().workspace)),
    );
    if (!parsed.ok) throw new Error("Workspace did not round-trip.");
    store.setWorkspace(parsed.value);
    store.addSheet("coil");
    expect(names()).toEqual([
      "HOLDING REGISTERS 1",
      "Motor",
      "COILS 3",
    ]);
  });

  it("recovers old counters before a legacy name is renamed or deleted", () => {
    const legacy = createEmptyWorkspace();
    delete legacy.sheetNameCounters;
    legacy.sheets = [
      createRegisterSheet("Sheet 9", 0),
      createRegisterSheet("COILS Sheet 12", 1, "coil"),
      createRegisterSheet("Keep this name", 2, "input-register"),
    ];
    const store = useAppStore.getState();
    store.setWorkspace(legacy);
    expect(names()).toEqual(["Sheet 9", "COILS Sheet 12", "Keep this name"]);
    const first = legacy.sheets[0];
    const coil = legacy.sheets[1];
    if (first === undefined || coil === undefined)
      throw new Error("Missing legacy sheet.");
    store.renameSheet(first.sheetId, "Old registers");
    store.deleteSheet(coil.sheetId);
    store.addSheet("coil");
    store.addSheet();
    expect(names()).toEqual([
      "Old registers",
      "Keep this name",
      "COILS 13",
      "HOLDING REGISTERS 10",
    ]);
  });

  it("skips names occupied by closed sheets of another type", () => {
    const store = useAppStore.getState();
    const original = activeId();
    store.renameSheet(original, "COILS 1");
    store.closeSheet(original);
    store.addSheet("coil");
    expect(names()).toEqual(["COILS 1", "COILS 2"]);
  });

  it("does not reuse numbers after undo and retains the same name on redo", () => {
    const store = useAppStore.getState();
    store.addSheet("coil");
    const id = activeId();
    store.undo();
    store.redo();
    expect(
      useAppStore
        .getState()
        .workspace.sheets.find((sheet) => sheet.sheetId === id)?.name,
    ).toBe("COILS 1");
    store.undo();
    store.addSheet("coil");
    expect(names()).toEqual([
      "HOLDING REGISTERS 1",
      "COILS 2",
    ]);
  });

  it("round-trips an empty workspace and preserves the next number", () => {
    const store = useAppStore.getState();
    store.deleteSheet(activeId());
    expect(names()).toEqual([]);
    store.undo();
    expect(names()).toEqual(["HOLDING REGISTERS 1"]);
    store.redo();
    expect(names()).toEqual([]);
    const parsed = parseWorkspace(JSON.parse(serializeWorkspace(useAppStore.getState().workspace)));
    if (!parsed.ok) throw new Error("Cannot restore empty workspace.");
    store.setWorkspace(parsed.value);
    expect(names()).toEqual([]);
    store.addSheet();
    expect(names()).toEqual(["HOLDING REGISTERS 2"]);
  });

  it("recovers generated numbers but ignores unrelated custom suffixes", () => {
    const store = useAppStore.getState();
    const workspace = createEmptyWorkspace("HOLDING REGISTERS 8");
    delete workspace.sheetNameCounters;
    workspace.sheets.push(createRegisterSheet("Motor 99", 1));
    workspace.sheets.push(createRegisterSheet("VENDOR REGISTERS 7", 2, "vendor:registers"));
    store.setWorkspace(workspace);
    store.addSheet();
    store.addSheet("vendor:registers", "Vendor Registers (R/W)");
    expect(names().slice(-2)).toEqual(["HOLDING REGISTERS 9", "VENDOR REGISTERS 8"]);
  });

  it("checks duplicate names and preserves the source type", () => {
    const store = useAppStore.getState();
    store.addSheet("coil");
    const source = activeId();
    store.duplicateSheet(source);
    store.closeSheet(activeId());
    store.duplicateSheet(source);
    expect(names()).toEqual([
      "HOLDING REGISTERS 1",
      "COILS 1",
      "COILS 1 Copy 2",
      "COILS 1 Copy",
    ]);
    expect(
      useAppStore
        .getState()
        .workspace.sheets.slice(1)
        .every((sheet) => sheet.type === "coil"),
    ).toBe(true);
    store.addSheet("coil");
    expect(names().at(-1)).toBe("COILS 2");
  });

  it("uses plugin English titles and keeps plugin counters separate", () => {
    const store = useAppStore.getState();
    store.addSheet("vendor:registers", "Vendor Registers (R/W)");
    store.addSheet("other:registers", "Vendor Registers (R/W)");
    store.addSheet("vendor:registers", "Vendor Registers (R/W)");
    expect(names()).toEqual([
      "HOLDING REGISTERS 1",
      "VENDOR REGISTERS 1",
      "VENDOR REGISTERS 2",
      "VENDOR REGISTERS 3",
    ]);
  });

  it("keeps plugin punctuation and uses the type ID if the title is absent", () => {
    const store = useAppStore.getState();
    store.addSheet("vendor:custom", "Memobus registers · Non-Contiguous R/W");
    store.addSheet("vendor:other");
    expect(names().slice(-2)).toEqual([
      "MEMOBUS REGISTERS · NON-CONTIGUOUS R/W 1",
      "VENDOR:OTHER 1",
    ]);
    for (const sheet of useAppStore.getState().workspace.sheets) {
      expect(sheet.rows).toHaveLength(5);
    }
  });

  it("rejects exhausted legacy counters without changing the workspace", () => {
    const legacy = createEmptyWorkspace(`Sheet ${Number.MAX_SAFE_INTEGER}`);
    delete legacy.sheetNameCounters;
    const store = useAppStore.getState();
    store.setWorkspace(legacy);
    const before = useAppStore.getState().workspace;
    expect(() => store.addSheet()).toThrow("Sheet name counter is exhausted.");
    expect(useAppStore.getState().workspace).toBe(before);
  });
});
