import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEmptyWorkspace,
  createRegisterSheet,
  type RowId,
} from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { makeHost } from "../../test/make-app-host";

function fixtureHost() {
  const host = useAppStore.getState().host;
  if (host === null) throw new Error("Missing host");
  return host;
}

function fixture() {
  const state = useAppStore.getState();
  const sheet = state.workspace.sheets[0];
  const row = sheet?.rows[0];
  const other = sheet?.rows[1];
  if (!sheet || !row || !other) throw new Error("Missing fixture rows");
  return { state, sheet, row, other };
}

function recordSample(rowId: RowId) {
  const state = useAppStore.getState();
  state.commitRowAddress(rowId, "1");
  state.setTracePlaying(rowId, true);
  const binding = state.bindTrace(rowId);
  if (binding === null) throw new Error("Missing sample binding");
  const sample = {
    ...binding,
    key: rowId,
    requestId: "request-1",
    connectionId: "connection-1",
    sequence: 1,
    timestamp: 12345,
    no: 1,
    rawValue: 42,
    value: "42",
  };
  state.appendTraceSample(rowId, sample);
  return sample;
}

describe("Trace window lifecycle", () => {
  beforeEach(() => {
    const workspace = createEmptyWorkspace();
    workspace.sheets.push(createRegisterSheet("Second", 1));
    useAppStore.setState({
      workspace,
      host: makeHost().host,
      connectionState: "connected",
      traceWindows: {},
      traceWindowOrder: [],
      traceFocusRequest: null,
      selectedRowIds: [],
      undoStack: [],
      redoStack: [],
    });
  });

  it.each([false, true])(
    "activates an existing window without changing playing=%s or its model",
    (playing) => {
      const { state, row, other } = fixture();
      state.openTraceWindow(row.rowId);
      state.setTraceSpeed(row.rowId, 72);
      state.setTraceBufferSize(row.rowId, "500");
      recordSample(row.rowId);
      state.setTracePlaying(row.rowId, playing);
      state.setTraceAverage(row.rowId, "42", {
        sampleCount: 1,
        firstNo: 1,
        lastNo: 1,
      });
      state.openTraceWindow(other.rowId);
      const before = useAppStore.getState();
      const model = before.traceWindows[row.rowId];
      const request = before.traceFocusRequest;
      vi.mocked(fixtureHost().traceStart).mockClear();
      vi.mocked(fixtureHost().traceStop).mockClear();
      state.openTraceWindow(row.rowId);
      const after = useAppStore.getState();
      expect(after.traceWindowOrder).toEqual([other.rowId, row.rowId]);
      expect(after.traceWindows).toBe(before.traceWindows);
      expect(after.traceWindows[row.rowId]).toBe(model);
      expect(model?.buffer.snapshot()).toHaveLength(1);
      expect(model?.buffer.snapshot()[0]?.rawValue).toBe(42);
      expect(after.workspace).toBe(before.workspace);
      expect(after.traceFocusRequest).not.toBe(request);
      expect(after.traceFocusRequest?.rowId).toBe(row.rowId);
      expect(fixtureHost().traceStart).not.toHaveBeenCalled();
      expect(fixtureHost().traceStop).not.toHaveBeenCalled();
    },
  );

  it("closes and reopens with a fresh empty model and generation", () => {
    const { state, row } = fixture();
    state.openTraceWindow(row.rowId);
    state.setTraceSpeed(row.rowId, 72);
    const oldSample = recordSample(row.rowId);
    const previous = useAppStore.getState().traceWindows[row.rowId];
    state.closeTraceWindow(row.rowId);
    expect(fixtureHost().traceStop).toHaveBeenCalledWith(row.rowId);
    expect(useAppStore.getState().traceFocusRequest).toBeNull();
    state.openTraceWindow(row.rowId);
    const current = useAppStore.getState().traceWindows[row.rowId];
    expect(current).not.toBe(previous);
    expect(current?.generation).toBeGreaterThan(previous?.generation ?? 0);
    expect(current?.buffer.length).toBe(0);
    expect(current?.speed).toBe(40);
    expect(current?.playing).toBe(false);
    state.setTracePlaying(row.rowId, true);
    state.bindTrace(row.rowId);
    state.appendTraceSample(row.rowId, oldSample);
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.length).toBe(
      0,
    );
  });

  it("orders imported numeric row IDs independently of object property order", () => {
    const { state, sheet, row, other } = fixture();
    const firstId = "1" as RowId;
    const secondId = "2" as RowId;
    useAppStore.setState({
      workspace: {
        ...state.workspace,
        sheets: [
          {
            ...sheet,
            rows: [
              { ...row, rowId: firstId },
              { ...other, rowId: secondId },
            ],
          },
        ],
      },
    });
    state.openTraceWindow(firstId);
    state.openTraceWindow(secondId);
    state.openTraceWindow(firstId);
    expect(useAppStore.getState().traceWindowOrder).toEqual([
      secondId,
      firstId,
    ]);
    state.closeTraceWindow(firstId);
    expect(useAppStore.getState().traceWindowOrder).toEqual([secondId]);
  });

  it("deletes selected rows and does not restore windows on undo", () => {
    const { state, sheet, row, other } = fixture();
    state.openTraceWindow(row.rowId);
    state.openTraceWindow(other.rowId);
    useAppStore.setState({ selectedRowIds: [row.rowId] });
    state.deleteSelectedRows(sheet.sheetId);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
    expect(useAppStore.getState().traceWindows[other.rowId]).toBeDefined();
    expect(fixtureHost().traceStop).toHaveBeenCalledWith(row.rowId);
    state.undo();
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
  });

  it.each(["deleteSheet", "closeOtherSheets"] as const)(
    "cleans up removed windows through %s",
    (action) => {
      const { state, sheet, row } = fixture();
      const remainingSheet = state.workspace.sheets[1];
      const remainingRow = remainingSheet?.rows[0];
      if (!remainingSheet || !remainingRow)
        throw new Error("Missing second sheet");
      state.openTraceWindow(remainingRow.rowId);
      state.openTraceWindow(row.rowId);
      state[action](
        action === "deleteSheet" ? sheet.sheetId : remainingSheet.sheetId,
      );
      expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
      expect(
        useAppStore.getState().traceWindows[remainingRow.rowId],
      ).toBeDefined();
      expect(useAppStore.getState().traceFocusRequest).toBeNull();
      expect(fixtureHost().traceStop).toHaveBeenCalledWith(row.rowId);
    },
  );

  it("keeps windows and playing state when switching sheets", () => {
    const { state, row } = fixture();
    const otherSheet = state.workspace.sheets[1];
    if (!otherSheet) throw new Error("Missing second sheet");
    state.openTraceWindow(row.rowId);
    state.setTracePlaying(row.rowId, true);
    const model = useAppStore.getState().traceWindows[row.rowId];
    state.setActiveSheetId(otherSheet.sheetId);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBe(model);
  });

  it.each([
    { dataType: "string" as const, registerCount: 2 },
    { dataType: "float32" as const, registerCount: 1 },
    { dataType: "unix-timestamp" as const, registerCount: 3 },
  ])("rejects unsupported new windows: $dataType/$registerCount", (patch) => {
    const { state, row } = fixture();
    state.updateRow(row.rowId, (current) => ({ ...current, ...patch }));
    state.openTraceWindow(row.rowId);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
  });

  it("allows activation after the row becomes unsupported and ignores missing rows", () => {
    const { state, row } = fixture();
    state.openTraceWindow(row.rowId);
    state.updateRow(row.rowId, (current) => ({
      ...current,
      dataType: "string",
      registerCount: 2,
    }));
    const model = useAppStore.getState().traceWindows[row.rowId];
    state.openTraceWindow(row.rowId);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBe(model);
    state.openTraceWindow("missing" as RowId);
    expect(Object.keys(useAppStore.getState().traceWindows)).toEqual([
      row.rowId,
    ]);
  });
});
