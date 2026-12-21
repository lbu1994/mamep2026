import { beforeEach, describe, it, expect, vi } from "vitest";
import {
  createEmptyWorkspace,
  createRegisterSheet,
  createEmptyRow,
  ok,
  type RegisterSheet,
} from "@mamep2026/domain";
import {
  AutoSaveCoordinator,
  serializeWorkspace,
  parseWorkspace,
} from "@mamep2026/workspace";
import {
  parseRegisterCsv,
  prepareRegisterCsvImport,
  serializeRegisterCsv,
} from "@mamep2026/register-table/register-csv";
import { useAppStore } from "../../src/state/app-store";
import type { CsvTarget } from "../../src/state/slices/register-csv";
import { makeHost } from "../../src/test/make-app-host";

const get = useAppStore.getState;
function current() {
  const state = get();
  const sheet = state.workspace.sheets.find(
    (item) =>
      item.sheetId === (state.activeSheetId ?? state.workspace.activeSheetId),
  );
  if (!sheet) throw new Error("Missing table");
  return sheet;
}
function target(): CsvTarget {
  return {
    sheet: current(),
    workspaceId: get().workspace.workspaceId,
    resolver: get().dataTypeResolver,
    anchor: get().selectedRowIds.at(-1) ?? null,
  };
}
function load(text: string, sheet = current()) {
  return prepareRegisterCsvImport(
    parseRegisterCsv(text),
    sheet,
    get().dataTypeResolver,
  );
}
const input =
  "Name,Address(DEC),Data,Type,Comment\nNew,42,12.3,unsigned-0.1,First\n,,,,\nLast,42,10,hex,Duplicate\n";
beforeEach(() => {
  const workspace = createEmptyWorkspace();
  const sheet = createRegisterSheet("Target", 0);
  sheet.rows = ["A", "B"].map((name, index) => ({
    ...createEmptyRow(),
    order: index + 1,
    name,
  }));
  sheet.slaveAddress = 15;
  sheet.addressTransform = { enabled: true, transformId: "target:adjust" };
  workspace.sheets = [sheet];
  workspace.activeSheetId = sheet.sheetId;
  useAppStore.setState({
    workspace,
    activeSheetId: sheet.sheetId,
    undoStack: [],
    redoStack: [],
    selectedRowIds: [],
    unavailablePluginSheetIds: new Set(),
    connectionState: "connected",
    host: makeHost().host,
  });
});

describe("Register CSV import and history", () => {
  it.each([
    ["new", ["New", "", "Last"]],
    ["append", ["A", "B", "New", "", "Last"]],
    ["insert", ["A", "New", "", "Last", "B"]],
    ["replace", ["New", "", "Last"]],
  ] as const)("applies %s in one undoable edit", (operation, names) => {
    const original = current();
    get().setSelectedRowIds(original.rows.map((row) => row.rowId));
    const draft = load(input);
    expect(current()).toBe(original);
    expect(
      get().applyRegisterCsvImport(target(), draft, operation, "Imported"),
    ).toBe("ok");
    expect(current().rows.map((row) => row.name)).toEqual(names);
    expect(current().rows.map((row) => row.order)).toEqual(
      names.map((_, index) => index + 1),
    );
    expect(new Set(current().rows.map((row) => row.rowId)).size).toBe(
      names.length,
    );
    expect(current().addressTransform).toEqual(
      operation === "new" ? null : original.addressTransform,
    );
    expect(current().slaveAddress).toBe(operation === "new" ? 1 : 15);
    expect(get().undoStack).toHaveLength(1);
    get().undo();
    expect(current().rows.map((row) => row.name)).toEqual(["A", "B"]);
    get().redo();
    const restored = get().workspace.sheets.find(
      (sheet) => sheet.name === (operation === "new" ? "Imported" : "Target"),
    );
    expect(restored?.rows.map((row) => row.name)).toEqual(names);
    expect(
      restored?.rows.find((row) => row.name === "New")?.registerValues?.[0]
        ?.value,
    ).toBe(123);
  });

  it("preserves earlier history and ignores read results for replaced rows", () => {
    const old = current().rows[0];
    if (!old) throw new Error("Missing row");
    get().setPollingEnabled(old.rowId, true);
    const previous = get().undoStack.length;
    expect(
      get().applyRegisterCsvImport(target(), load(input), "replace", ""),
    ).toBe("ok");
    expect(get().undoStack).toHaveLength(previous + 1);
    get().updateRow(old.rowId, (row) => ({ ...row, cellText: "stale" }));
    expect(current().rows[0]?.cellText).toBe("12.3");
    expect(current().rows.every((row) => !row.pollingEnabled)).toBe(true);
    expect(get().host?.readRow).not.toHaveBeenCalled();
    expect(get().host?.writeRow).not.toHaveBeenCalled();
    get().undo();
    expect(current().rows[0]?.pollingEnabled).toBe(true);
  });

  it("rejects a stale insert, removed table, plugin change and switched workspace", () => {
    get().setSelectedRowIds(current().rows.map((row) => row.rowId));
    const before = target();
    const draft = load(input);
    get().setSelectedRowIds([]);
    expect(get().applyRegisterCsvImport(before, draft, "insert", "")).toBe(
      "stale",
    );
    useAppStore.setState({
      unavailablePluginSheetIds: new Set([before.sheet.sheetId]),
    });
    expect(get().applyRegisterCsvImport(before, draft, "append", "")).toBe(
      "stale",
    );
    useAppStore.setState({
      unavailablePluginSheetIds: new Set(),
      activeSheetId: createRegisterSheet("Other", 1).sheetId,
    });
    expect(get().applyRegisterCsvImport(before, draft, "replace", "")).toBe(
      "stale",
    );
    useAppStore.setState({
      workspace: createEmptyWorkspace(),
      activeSheetId: null,
    });
    expect(get().applyRegisterCsvImport(before, draft, "new", "")).toBe(
      "stale",
    );
    expect(get().undoStack).toHaveLength(0);
  });

  it("checks all tables including closed sheets before changing history", () => {
    const hidden = createRegisterSheet("Hidden", 1);
    hidden.open = false;
    hidden.rows = [
      { ...createEmptyRow(), registerCount: 50000 },
      { ...createEmptyRow(), registerCount: 49994 },
    ];
    const workspace = { ...get().workspace, sheets: [current(), hidden] };
    useAppStore.setState({ workspace });
    expect(
      get().applyRegisterCsvImport(target(), load(input), "append", ""),
    ).toBe("limit");
    expect(get().workspace).toBe(workspace);
    expect(get().undoStack).toEqual([]);
  });
});

describe("Register CSV exchange", () => {
  it.each(["holding-register", "input-register", "coil", "discrete-input"])(
    "applies the destination rules for %s",
    (type) => {
      const sheet = createRegisterSheet("Target", 0, type);
      const result = load("Address,Data,Type\n12,1,hex", sheet);
      const bit = type === "coil" || type === "discrete-input";
      expect(result.rows[0]?.dataType).toBe(bit ? "bool" : "hex");
      expect(result.rows[0]?.registerValues?.[0]?.value).toBe(1);
      expect(result.issues.length).toBe(bit ? 1 : 0);
    },
  );

  it("uses a registered plugin until it is removed, then refuses the old preview", () => {
    const resolver = get().dataTypeResolver;
    const type = "test:csv-value";
    expect(
      resolver.register(type, {
        unitCount: 1,
        parse: () => ok({ units: [17] }),
        format: () => "custom",
      }).ok,
    ).toBe(true);
    const input = "Name,Address,Type,Data\nPlugin,10,test:csv-value,custom";
    const original = target();
    const draft = load(input);
    resolver.remove(type);
    expect(draft.rows[0]?.registerValues?.[0]?.value).toBe(17);
    expect(get().applyRegisterCsvImport(original, draft, "replace", "")).toBe(
      "stale",
    );
    const fallback = load(input);
    expect(fallback.rows[0]).toMatchObject({
      name: "Plugin",
      dataType: "hex",
      cellText: "",
    });
  });
  it("round trips all rows in simple mode regardless of the selection", () => {
    const rows = load(input).rows;
    get().setSelectedRowIds(rows.slice(0, 1).map((row) => row.rowId));
    const draft = load(serializeRegisterCsv({ ...current(), rows }, "simple"));
    expect(
      draft.rows.map((row) => [
        row.name,
        row.addressValue?.value,
        row.cellText,
      ]),
    ).toEqual([
      ["New", 42, "12.3"],
      ["", undefined, ""],
      ["Last", 42, "0010"],
    ]);
    expect(draft.rows[0]?.rowId).not.toBe(rows[0]?.rowId);
  });

  it("persists complete parent, word and bit data through the autosave coordinator and current schema", async () => {
    const source: RegisterSheet = {
      ...current(),
      slaveAddress: 23,
      rows: load("Name,Address,Type,Data\nMain,100-101,hex,0001 0002").rows,
    };
    const row = source.rows[0];
    const meta = row?.registers?.[0];
    if (!row || !meta) throw new Error("Expected word metadata");
    meta.name = "First";
    meta.dataType = "binary";
    row.bitNames = [
      Array.from({ length: 16 }, (_, bit) => (bit === 0 ? "Ready" : "")),
      null,
    ];
    let saved = "";
    const saver = new AutoSaveCoordinator(
      {
        save: async (workspace) => {
          saved = serializeWorkspace(workspace);
          return ok(undefined);
        },
        load: async () => parseWorkspace(JSON.parse(saved)),
        clear: vi.fn(),
        reset: vi.fn(),
        export: vi.fn(),
        import: vi.fn(),
        createBackup: vi.fn(),
        getRecoveryInfo: () => null,
      },
      { debounceMs: 100, now: Date.now, schedule: () => ({ cancel: vi.fn() }) },
    );
    const unsubscribe = useAppStore.subscribe((state, prev) => {
      if (state.workspace !== prev.workspace)
        saver.scheduleSave(state.workspace);
    });
    try {
      const draft = load(serializeRegisterCsv(source, "full"));
      expect(draft.issues).toEqual([]);
      expect(
        get().applyRegisterCsvImport(target(), draft, "new", "Roundtrip"),
      ).toBe("ok");
      expect((await saver.flush()).ok).toBe(true);
      const restored = parseWorkspace(JSON.parse(saved));
      if (!restored.ok) throw new Error(restored.error.code);
      const sheet = restored.value.sheets.at(-1);
      expect(sheet).toMatchObject({
        name: "Roundtrip",
        slaveAddress: 23,
        addressTransform: null,
      });
      expect(sheet?.rows[0]?.bitNames?.[0]?.[0]).toBe("Ready");
      expect(sheet?.rows[0]?.registers?.[0]).toMatchObject({
        name: "First",
        dataType: "binary",
      });
      expect(sheet?.rows[0]?.registerValues?.map((raw) => raw.value)).toEqual([
        1, 2,
      ]);
    } finally {
      unsubscribe();
    }
  });

  it("exports exactly 17000 data records for 1000 collapsed binary rows", () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({
      ...createEmptyRow(),
      dataType: "binary",
      order: index + 1,
    }));
    const file = parseRegisterCsv(
      serializeRegisterCsv({ ...current(), rows }, "full"),
    );
    expect(file.records).toHaveLength(17000);
    const draft = prepareRegisterCsvImport(file, current());
    expect(draft.issues).toEqual([]);
    expect(draft.rows).toHaveLength(1000);
  });
});
