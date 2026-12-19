import { makeHost } from "../test/make-app-host";
import { RegisterAddress } from "@mamep2026/domain";
import type { TraceWindowSample } from "./app-store";
import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyWorkspace, type RegisterRow, type RowId } from "@mamep2026/domain";
import { useAppStore } from "./app-store";
import { initI18n } from "../i18n";
import { firstSheetId, clearAllSheetRows, resetWorkspace } from "./app-store.test-utils";

beforeEach(resetWorkspace);

describe("workspaceImportDraft（工作区导入，2026-08-29）", () => {
  function firstRowId(): RowId {
    const sheet = useAppStore.getState().workspace.sheets[0];
    const row = sheet?.rows[0];
    if (row === undefined) throw new Error("missing row");
    return row.rowId;
  }

  function canUndo(): boolean {
    return useAppStore.getState().undoStack.length > 0;
  }

  function canRedo(): boolean {
    return useAppStore.getState().redoStack.length > 0;
  }

  it("初始为 null；setWorkspaceImportDraft 写入草稿", () => {
    const store = useAppStore.getState();
    expect(store.workspaceImportDraft).toBeNull();
    const workspace = createEmptyWorkspace();
    useAppStore.getState().setWorkspaceImportDraft({
      workspace,
      preview: {
        name: "Imported",
        sheets: 1,
        rows: 0,
        connections: 1,
        schemaVersion: 4,
      },
    });
    expect(useAppStore.getState().workspaceImportDraft?.preview.name).toBe("Imported");
  });

  it("applyWorkspaceImport 替换工作区、清空撤销栈并清除草稿", () => {
    // setWorkspace 内部调用 applyLanguage：需先初始化 i18n。
    initI18n();
    const store = useAppStore.getState();
    store.setRowName(firstRowId(), "Draft Edit");
    expect(canUndo()).toBe(true);
    const imported = createEmptyWorkspace();
    imported.name = "Imported Workspace";
    useAppStore.getState().setWorkspaceImportDraft({
      workspace: imported,
      preview: {
        name: imported.name,
        sheets: 1,
        rows: 0,
        connections: 1,
        schemaVersion: 5,
      },
    });
    useAppStore.getState().applyWorkspaceImport();
    const state = useAppStore.getState();
    expect(state.workspace.name).toBe("Imported Workspace");
    expect(state.workspaceImportDraft).toBeNull();
    expect(canUndo()).toBe(false);
    expect(canRedo()).toBe(false);
  });

  it("applyWorkspaceImport 的过期草稿版本不覆盖新工作区", () => {
    initI18n();
    const stale = {
      workspace: createEmptyWorkspace(),
      preview: {
        name: "Stale",
        sheets: 1,
        rows: 0,
        connections: 1,
        schemaVersion: 5,
      },
    };
    const current = {
      workspace: createEmptyWorkspace(),
      preview: {
        name: "Current",
        sheets: 1,
        rows: 0,
        connections: 1,
        schemaVersion: 5,
      },
    };
    const before = useAppStore.getState().workspace;
    useAppStore.getState().setWorkspaceImportDraft(current);

    useAppStore.getState().applyWorkspaceImport(stale);

    expect(useAppStore.getState().workspace).toBe(before);
    expect(useAppStore.getState().workspaceImportDraft).toBe(current);
  });

  it("无草稿时 applyWorkspaceImport 为 no-op", () => {
    const before = useAppStore.getState().workspace;
    useAppStore.getState().applyWorkspaceImport();
    expect(useAppStore.getState().workspace).toBe(before);
  });
});

describe("traceWindows（TM 追踪窗口）", () => {
  it("does not bind a floating-point trace with the wrong register width", () => {
    const row = addFirstRowForTrace();
    useAppStore.getState().openTraceWindow(row.rowId);
    startTraceForTest(row);
    useAppStore
      .getState()
      .updateRow(row.rowId, (current) => ({ ...current, dataType: "float64", registerCount: 2 }));
    expect(useAppStore.getState().bindTrace(row.rowId)).toBeNull();
    useAppStore.getState().updateRow(row.rowId, (current) => ({ ...current, registerCount: 4 }));
    expect(useAppStore.getState().bindTrace(row.rowId)?.quantity).toBe(4);
  });
  function addFirstRowForTrace() {
    clearAllSheetRows();
    const id = firstSheetId();
    useAppStore.getState().addRow(id);
    const sheet = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === id);
    const row = sheet?.rows[0];
    if (row === undefined) throw new Error("missing row");
    return row;
  }

  function startTraceForTest(row: RegisterRow): TraceWindowSample {
    const address = RegisterAddress.create(1);
    if (!address.ok) throw new Error("invalid test address");
    useAppStore.getState().updateRow(row.rowId, (current) => ({
      ...current,
      addressValue: address.value,
    }));
    useAppStore.setState({
      host: makeHost().host,
      connectionState: "connected",
    });
    useAppStore.getState().setTracePlaying(row.rowId, true);
    const binding = useAppStore.getState().bindTrace(row.rowId);
    if (binding === null) throw new Error("missing binding");
    return {
      ...binding,
      key: row.rowId,
      requestId: "request-1",
      connectionId: "connection-1",
      sequence: 1,
      timestamp: 12345,
      no: 1,
      rawValue: 123,
      value: "123",
    };
  }

  it("openTraceWindow 打开窗口但初始不自动开始采样（playing=false）", () => {
    const row = addFirstRowForTrace();
    useAppStore.getState().openTraceWindow(row.rowId);
    const model = useAppStore.getState().traceWindows[row.rowId];
    expect(model).toBeDefined();
    expect(model?.playing).toBe(false);
    expect(model?.buffer.snapshot()).toEqual([]);
    expect(model?.averageStats).toBeNull();
  });

  it("Trace 样本保存原始值和采样时 Type", () => {
    const row = addFirstRowForTrace();
    useAppStore.getState().openTraceWindow(row.rowId);
    const identity = startTraceForTest(row);
    useAppStore.getState().appendTraceSample(row.rowId, {
      ...identity,
      no: 1,
      value: "12.3",
      rawValue: 123,
      dataType: "unsigned-0.1",
    });
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.snapshot()).toEqual([
      {
        ...identity,
        no: 1,
        value: "12.3",
        rawValue: 123,
        dataType: "unsigned-0.1",
      },
    ]);
  });

  it("缩小 Buffer Size 时立即截断并清除旧统计结果", () => {
    const row = addFirstRowForTrace();
    useAppStore.getState().openTraceWindow(row.rowId);
    const identity = startTraceForTest(row);
    for (let no = 1; no <= 101; no += 1) {
      useAppStore.getState().appendTraceSample(row.rowId, {
        ...identity,
        no,
        value: String(no),
        rawValue: no,
        dataType: "unsigned",
      });
    }
    useAppStore.getState().setTraceAverage(row.rowId, "51", {
      sampleCount: 101,
      firstNo: 1,
      lastNo: 101,
    });

    useAppStore.getState().setTraceBufferSize(row.rowId, "100");
    const model = useAppStore.getState().traceWindows[row.rowId];
    expect(model?.buffer.snapshot()).toHaveLength(100);
    expect(model?.buffer.snapshot()[0]?.no).toBe(2);
    expect(model?.buffer.snapshot().at(-1)?.no).toBe(101);
    expect(model?.average).toBeNull();
    expect(model?.averageStats).toBeNull();
  });

  it("rejects paused and old-generation samples, retains timestamps, and clears independently", () => {
    const row = addFirstRowForTrace();
    useAppStore.getState().openTraceWindow(row.rowId);
    const old = startTraceForTest(row);
    useAppStore.getState().appendTraceSample(row.rowId, old);
    useAppStore.getState().setTracePlaying(row.rowId, false);
    useAppStore.getState().appendTraceSample(row.rowId, old);
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.length).toBe(1);
    useAppStore.getState().setTracePlaying(row.rowId, true);
    const resumed = useAppStore.getState().bindTrace(row.rowId);
    if (resumed === null) throw new Error("missing binding");
    useAppStore.getState().appendTraceSample(row.rowId, old);
    useAppStore.getState().appendTraceSample(row.rowId, { ...old, ...resumed });
    expect(
      useAppStore
        .getState()
        .traceWindows[row.rowId]?.buffer.snapshot()
        .map((sample) => [sample.no, sample.timestamp]),
    ).toEqual([
      [1, 12345],
      [2, 12345],
    ]);
    useAppStore.getState().clearTrace(row.rowId);
    const cleared = useAppStore.getState().traceWindows[row.rowId];
    expect(cleared?.playing).toBe(true);
    expect(cleared?.generation).toBeGreaterThan(resumed.generation);
    expect(cleared?.buffer.length).toBe(0);
    useAppStore.getState().appendTraceSample(row.rowId, { ...old, ...resumed });
    expect(cleared?.buffer.length).toBe(0);
    const restarted = useAppStore.getState().bindTrace(row.rowId);
    if (restarted === null) throw new Error("missing binding");
    useAppStore.getState().appendTraceSample(row.rowId, { ...old, ...restarted });
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.snapshot()[0]?.no).toBe(1);
    useAppStore.getState().setTracePlaying(row.rowId, false);
    useAppStore.getState().clearTrace(row.rowId);
    expect(useAppStore.getState().traceWindows[row.rowId]?.playing).toBe(false);
  });

  it("invalidates immediately on rebind, deletion, and disconnect", () => {
    const row = addFirstRowForTrace();
    useAppStore.getState().openTraceWindow(row.rowId);
    const old = startTraceForTest(row);
    const sheetId = firstSheetId();
    const state = useAppStore.getState();
    useAppStore.setState({
      workspace: {
        ...state.workspace,
        sheets: state.workspace.sheets.map((sheet) =>
          sheet.sheetId === sheetId ? { ...sheet, slaveAddress: 8 } : sheet,
        ),
      },
    });
    useAppStore.getState().appendTraceSample(row.rowId, old);
    expect(useAppStore.getState().traceWindows[row.rowId]?.binding).toBeNull();
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.length).toBe(0);
    const rebound = useAppStore.getState().bindTrace(row.rowId);
    if (rebound === null) throw new Error("missing binding");
    useAppStore.getState().appendTraceSample(row.rowId, { ...old, ...rebound });
    useAppStore.getState().setConnectionState("disconnected");
    useAppStore.getState().appendTraceSample(row.rowId, { ...old, ...rebound });
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.length).toBe(1);
    clearAllSheetRows();
    useAppStore.getState().appendTraceSample(row.rowId, old);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
  });

  it("打开和关闭 Trace 窗口只更新会话状态", () => {
    const row = addFirstRowForTrace();
    const before = useAppStore.getState().workspace;
    useAppStore.getState().openTraceWindow(row.rowId);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeDefined();
    expect(useAppStore.getState().workspace).toBe(before);
    useAppStore.getState().closeTraceWindow(row.rowId);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
    expect(useAppStore.getState().workspace).toBe(before);
  });

  it("closeTraceWindow 找不到行时仅删除窗口，不重建 workspace", () => {
    const before = useAppStore.getState().workspace;
    useAppStore.getState().openTraceWindow("missing" as RowId);
    useAppStore.getState().closeTraceWindow("missing" as RowId);
    const after = useAppStore.getState();
    expect(after.traceWindows["missing"]).toBeUndefined();
    expect(after.workspace).toBe(before);
  });
});

describe("themeConfig（VSCode 完整主题注入）", () => {
  it("默认 null（浏览器/Electron 回退 buildTheme 两态）", () => {
    expect(useAppStore.getState().themeConfig).toBeNull();
  });

  it("setThemeConfig 写入完整主题且不触碰工作区（运行时派生，不持久化）", () => {
    const before = useAppStore.getState().workspace;
    useAppStore.getState().setThemeConfig({ token: { colorBgContainer: "#1e1e1e" } });
    const after = useAppStore.getState();
    expect(after.themeConfig?.token?.colorBgContainer).toBe("#1e1e1e");
    expect(after.workspace).toBe(before);
  });

  it("setThemeConfig(null) 清除宿主主题（回退两态）", () => {
    useAppStore.getState().setThemeConfig({ token: { colorBgContainer: "#1e1e1e" } });
    useAppStore.getState().setThemeConfig(null);
    expect(useAppStore.getState().themeConfig).toBeNull();
  });
});
