import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyWorkspace,
  createMamepError,
  fail,
  type DataType,
  type RowId,
} from "@mamep2026/domain";
import { useAppStore } from "./app-store";
import { initI18n } from "../i18n";
import { buildTreeRows, type VirtualChildRow } from "../features/register-table/rows/tree-rows";
import { sheetNames, firstSheetId, resetWorkspace } from "./app-store.test-utils";

beforeEach(resetWorkspace);

describe("commitCellText（Data 单元格提交校验）", () => {
  function resetRowStatus(): void {
    useAppStore.setState({
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  }

  function addFirstRow() {
    const id = firstSheetId();
    useAppStore.getState().addRow(id);
    const sheet = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === id);
    const row = sheet?.rows[0];
    if (row === undefined) throw new Error("missing row");
    // createEmptyRow 默认 dataType=hex；校验断言用 unsigned 的 DATA_INVALID_NUMBER。
    useAppStore.getState().updateRow(row.rowId, (r) => ({ ...r, dataType: "unsigned" }));
    const updated = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (updated === undefined) throw new Error("missing updated row");
    return updated;
  }

  it("提交合法值：写 cellText、置编辑完成态、返回 ok", () => {
    resetRowStatus();
    const row = addFirstRow();
    const result = useAppStore.getState().commitCellText(row.rowId, "42");
    expect(result.ok).toBe(true);
    const updated = useAppStore.getState().workspace.sheets[0]?.rows[0];
    expect(updated?.cellText).toBe("42");
    expect(useAppStore.getState().rowDirty[row.rowId]).toBe(true);
    expect(useAppStore.getState().cellValidationErrors[`${row.rowId}:data`]).toBeUndefined();
  });

  it("提交非法值：保留用户输入、记录校验错误、不置编辑完成态、返回失败", () => {
    resetRowStatus();
    const row = addFirstRow();
    const result = useAppStore.getState().commitCellText(row.rowId, "zz");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DATA_INVALID_NUMBER");
    const updated = useAppStore.getState().workspace.sheets[0]?.rows[0];
    // §23：校验失败保留用户输入。
    expect(updated?.cellText).toBe("zz");
    expect(useAppStore.getState().cellValidationErrors[`${row.rowId}:data`]).toEqual({
      messageKey: "errors.dataInvalidNumber",
      detail: "DATA_INVALID_NUMBER",
    });
    expect(useAppStore.getState().rowDirty[row.rowId]).toBeUndefined();
  });

  it("提交非规范写法：写回规范文本并置编辑完成态", () => {
    resetRowStatus();
    const row = addFirstRow();
    const result = useAppStore.getState().commitCellText(row.rowId, "0005");
    expect(result.ok).toBe(true);
    const updated = useAppStore.getState().workspace.sheets[0]?.rows[0];
    expect(updated?.cellText).toBe("5");
    expect(useAppStore.getState().rowDirty[row.rowId]).toBe(true);
  });

  it("提交等价形式：写回规范文本但不置编辑完成态", () => {
    resetRowStatus();
    const row = addFirstRow();
    // 值与显示文本已是规范形式（hex 00AB），改输入小写等价写法。
    useAppStore.getState().updateRow(row.rowId, (r) => ({
      ...r,
      dataType: "hex",
      cellText: "00AB",
    }));
    const result = useAppStore.getState().commitCellText(row.rowId, "00ab");
    expect(result.ok).toBe(true);
    const updated = useAppStore.getState().workspace.sheets[0]?.rows[0];
    expect(updated?.cellText).toBe("00AB");
    expect(useAppStore.getState().rowDirty[row.rowId]).toBeUndefined();
  });

  it("范围行父行提交：同步 registerValues，子行显示随父行文本更新（2026-09-11 bug 修复）", () => {
    resetRowStatus();
    const sheetId = firstSheetId();
    useAppStore.getState().addRow(sheetId);
    const added = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === sheetId)
      ?.rows[0];
    if (added === undefined) throw new Error("missing row");
    useAppStore.getState().commitRowAddress(added.rowId, "1000-1001");
    // 模拟已读取：registerValues=[0x1234, 0xABCD]、cellText="1234 ABCD"。
    useAppStore.getState().updateRow(added.rowId, (r) => ({
      ...r,
      dataType: "hex" as DataType,
      cellText: "1234 ABCD",
      registerValues: [{ value: 0x1234 }, { value: 0xabcd }],
    }));

    const result = useAppStore.getState().commitCellText(added.rowId, "FFFF 0000");
    expect(result.ok).toBe(true);
    const row = useAppStore
      .getState()
      .workspace.sheets.flatMap((s) => s.rows)
      .find((r) => r.rowId === added.rowId);
    expect(row?.cellText).toBe("FFFF 0000");
    // 原始值单一事实源随提交同步（子行 / 位明细数据源）。
    expect(row?.registerValues?.map((v) => v.value)).toEqual([0xffff, 0x0000]);
    // 子行显示与父行文本一致。
    const tree = buildTreeRows(row === undefined ? [] : [row]);
    expect(tree.ok).toBe(true);
    if (!tree.ok) throw new Error(tree.error.technicalMessage);
    const parent = tree.value[0] as {
      children?: VirtualChildRow[];
    };
    expect(parent.children?.map((c) => c.__virtualChild.dataText)).toEqual(["FFFF", "0000"]);
  });

  // ---- 撤销/重做（TECH_DESIGN §24.4，PRD §8.3 P1）----
  describe("撤销/重做", () => {
    beforeEach(() => {
      useAppStore.setState({ undoStack: [], redoStack: [] });
    });

    function firstRowId(): RowId {
      const sheet = useAppStore.getState().workspace.sheets[0];
      const row = sheet?.rows[0];
      if (row === undefined) throw new Error("missing row");
      return row.rowId;
    }

    function findRowById(rowId: RowId) {
      return useAppStore
        .getState()
        .workspace.sheets.flatMap((s) => s.rows)
        .find((r) => r.rowId === rowId);
    }

    function canUndo(): boolean {
      return useAppStore.getState().undoStack.length > 0;
    }

    function canRedo(): boolean {
      return useAppStore.getState().redoStack.length > 0;
    }

    it("改名可撤销/重做", () => {
      const store = useAppStore.getState();
      const rowId = firstRowId();
      store.setRowName(rowId, "New Name");
      expect(findRowById(rowId)?.name).toBe("New Name");
      expect(canUndo()).toBe(true);
      store.undo();
      expect(findRowById(rowId)?.name).not.toBe("New Name");
      expect(canRedo()).toBe(true);
      store.redo();
      expect(findRowById(rowId)?.name).toBe("New Name");
    });

    it("删除行可撤销恢复（含行内容）与重做", () => {
      const store = useAppStore.getState();
      const sheetId = firstSheetId();
      const rowId = firstRowId();
      store.setRowName(rowId, "ToDelete");
      store.deleteRow(sheetId, rowId);
      expect(findRowById(rowId)).toBeUndefined();
      expect(canUndo()).toBe(true);
      store.undo();
      expect(findRowById(rowId)?.name).toBe("ToDelete");
      store.redo();
      expect(findRowById(rowId)).toBeUndefined();
    });

    it("新增行可撤销/重做", () => {
      const store = useAppStore.getState();
      const sheetId = firstSheetId();
      const beforeCount = store.workspace.sheets[0]?.rows.length ?? 0;
      store.addRow(sheetId);
      expect(useAppStore.getState().workspace.sheets[0]?.rows.length).toBe(beforeCount + 1);
      store.undo();
      expect(useAppStore.getState().workspace.sheets[0]?.rows.length).toBe(beforeCount);
      store.redo();
      expect(useAppStore.getState().workspace.sheets[0]?.rows.length).toBe(beforeCount + 1);
    });

    it("移动行可撤销（行顺序恢复）", () => {
      const store = useAppStore.getState();
      const sheetId = firstSheetId();
      const rows = store.workspace.sheets[0]?.rows ?? [];
      const first = rows[0];
      const second = rows[1];
      if (first === undefined || second === undefined) {
        throw new Error("need at least 2 rows");
      }
      const before = rows.map((r) => r.rowId);
      store.moveRow(sheetId, second.rowId, "up");
      expect(useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.rowId)[0]).toBe(
        second.rowId,
      );
      store.undo();
      expect(useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.rowId)).toEqual(before);
    });

    it("修改地址可撤销（含范围行 registerCount/registers 恢复）", () => {
      const store = useAppStore.getState();
      const rowId = firstRowId();
      store.commitRowAddress(rowId, "100-101");
      expect(findRowById(rowId)?.registerCount).toBe(2);
      store.undo();
      expect(findRowById(rowId)?.registerCount).toBe(1);
      store.redo();
      expect(findRowById(rowId)?.registerCount).toBe(2);
    });

    it("Data 单元格编辑不纳入撤销（§20.4 第 7 条）", () => {
      const store = useAppStore.getState();
      const rowId = firstRowId();
      store.commitCellText(rowId, "1234");
      expect(useAppStore.getState().undoStack.length).toBe(0);
      store.commitRowAddress(rowId, "100");
      expect(useAppStore.getState().undoStack.length).toBe(1);
      store.undo();
      expect(findRowById(rowId)?.cellText).toBe("1234");
    });

    it("设备读值不因撤销回退（§24.4「不撤销设备读取结果」）", () => {
      const store = useAppStore.getState();
      const rowId = firstRowId();
      store.commitRowAddress(rowId, "100");
      // 模拟轮询/读取覆盖 cellText（运行时路径，不入栈）。
      store.updateRow(rowId, (r) => ({ ...r, cellText: "9999" }));
      store.undo();
      expect(findRowById(rowId)?.cellText).toBe("9999");
    });

    it("新编辑截断重做栈", () => {
      const store = useAppStore.getState();
      const rowId = firstRowId();
      store.setRowName(rowId, "A");
      store.undo();
      expect(canRedo()).toBe(true);
      store.setRowName(rowId, "B");
      expect(canRedo()).toBe(false);
      expect(findRowById(rowId)?.name).toBe("B");
    });

    it("每表配置可撤销（radix/slaveAddress/writeVerify）", () => {
      const store = useAppStore.getState();
      const sheetId = firstSheetId();
      store.setSheetRegisterRadix(sheetId, "hex");
      store.setSheetSlaveAddress(sheetId, 9);
      store.setSheetWriteVerify(sheetId, { mode: "delayed", delayMs: 200 });
      expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe("hex");
      expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(9);
      expect(useAppStore.getState().workspace.sheets[0]?.writeVerify).toEqual({
        mode: "delayed",
        delayMs: 200,
      });
      store.undo();
      expect(useAppStore.getState().workspace.sheets[0]?.writeVerify).toEqual({
        mode: "off",
        delayMs: null,
      });
      store.undo();
      expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(1);
      store.undo();
      expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe("dec");
      store.redo();
      expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe("hex");
    });

    it("新增表可撤销/重做", () => {
      const store = useAppStore.getState();
      const before = sheetNames();
      store.addSheet();
      expect(sheetNames()).toContain("HOLDING REGISTERS Sheet 2");
      store.undo();
      expect(sheetNames()).toEqual(before);
      store.redo();
      expect(sheetNames()).toContain("HOLDING REGISTERS Sheet 2");
    });

    it("重命名表可撤销/重做", () => {
      const store = useAppStore.getState();
      const sheetId = firstSheetId();
      store.renameSheet(sheetId, "Renamed");
      expect(sheetNames()).toEqual(["Renamed"]);
      store.undo();
      expect(sheetNames()).toEqual(["HOLDING REGISTERS Sheet 1"]);
      store.redo();
      expect(sheetNames()).toEqual(["Renamed"]);
    });

    it("删除表可撤销/重做（多表场景）", () => {
      const store = useAppStore.getState();
      const sheetId = firstSheetId();
      store.addSheet();
      store.deleteSheet(sheetId);
      expect(sheetNames()).not.toContain("HOLDING REGISTERS Sheet 1");
      store.undo();
      expect(sheetNames()).toContain("HOLDING REGISTERS Sheet 1");
      store.redo();
      expect(sheetNames()).not.toContain("HOLDING REGISTERS Sheet 1");
    });

    it("删除唯一表后撤销恢复原表并移除保底默认表", () => {
      const store = useAppStore.getState();
      const sheetId = firstSheetId();
      expect(sheetNames()).toEqual(["HOLDING REGISTERS Sheet 1"]);
      store.deleteSheet(sheetId);
      // The fallback keeps the next allocated number.
      expect(sheetNames()).toEqual(["HOLDING REGISTERS Sheet 2"]);
      store.undo();
      // 撤销后应只有被恢复的原表（默认空表被移除）；原表带默认行。
      expect(sheetNames()).toEqual(["HOLDING REGISTERS Sheet 1"]);
      expect(store.workspace.sheets[0]?.rows.length).toBeGreaterThan(0);
    });

    it("移动表顺序可撤销/重做", () => {
      const store = useAppStore.getState();
      store.addSheet(); // Sheet 2
      store.addSheet(); // Sheet 3
      store.moveSheetTo(firstSheetId(), 2);
      expect(sheetNames()).toEqual([
        "HOLDING REGISTERS Sheet 2",
        "HOLDING REGISTERS Sheet 3",
        "HOLDING REGISTERS Sheet 1",
      ]);
      store.undo();
      expect(sheetNames()).toEqual([
        "HOLDING REGISTERS Sheet 1",
        "HOLDING REGISTERS Sheet 2",
        "HOLDING REGISTERS Sheet 3",
      ]);
      store.redo();
      expect(sheetNames()).toEqual([
        "HOLDING REGISTERS Sheet 2",
        "HOLDING REGISTERS Sheet 3",
        "HOLDING REGISTERS Sheet 1",
      ]);
    });

    it("撤销历史为会话状态：setWorkspace 加载时清空", () => {
      // setWorkspace 内部调用 applyLanguage：需先初始化 i18n（非组件测试默认未初始化）。
      initI18n();
      const store = useAppStore.getState();
      store.setRowName(firstRowId(), "X");
      expect(canUndo()).toBe(true);
      useAppStore.getState().setWorkspace(createEmptyWorkspace());
      expect(canUndo()).toBe(false);
      expect(canRedo()).toBe(false);
    });

    it("setWorkspaceRecovery 写入/清除恢复元数据", () => {
      const store = useAppStore.getState();
      store.setWorkspaceRecovery(null);
      expect(useAppStore.getState().workspaceRecovery).toBeNull();
      const info = {
        recovered: true,
        source: "backup" as const,
        recoveredAt: 1000,
        backupTimestamp: 900,
        errorCode: null,
      };
      store.setWorkspaceRecovery(info);
      expect(useAppStore.getState().workspaceRecovery).toEqual(info);
    });
  });

  it("非法提交后再次合法提交：清除校验错误并置编辑完成态", () => {
    resetRowStatus();
    const row = addFirstRow();
    useAppStore.getState().commitCellText(row.rowId, "zz");
    const result = useAppStore.getState().commitCellText(row.rowId, "42");
    expect(result.ok).toBe(true);
    expect(useAppStore.getState().cellValidationErrors[`${row.rowId}:data`]).toBeUndefined();
    expect(useAppStore.getState().rowDirty[row.rowId]).toBe(true);
  });

  it("编辑清除校验错误同时清除既有设备失败态（用户已接管值）", () => {
    resetRowStatus();
    const row = addFirstRow();
    useAppStore.getState().recordManualResult(
      row.rowId,
      fail(
        createMamepError({
          code: "REQUEST_TIMEOUT",
          category: "timeout",
          userMessageKey: "errors.requestTimeout",
          technicalMessage: "timeout",
        }),
      ),
      "read",
    );
    useAppStore.getState().commitCellText(row.rowId, "zz");
    expect(useAppStore.getState().rowResults[row.rowId]).toBeUndefined();
    expect(useAppStore.getState().cellValidationErrors[`${row.rowId}:data`]).toBeTruthy();
  });
});
