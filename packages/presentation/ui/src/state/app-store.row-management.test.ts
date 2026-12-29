import { beforeEach, describe, expect, it } from "vitest";
import { createMamepError, fail, ok, type RowId } from "@mamep2026/domain";
import { useAppStore } from "./app-store";
import { firstSheetId, clearAllSheetRows, resetWorkspace } from "./app-store.test-utils";

beforeEach(resetWorkspace);

describe("row selection actions", () => {
  it("setSelectedRowIds 保存多选集合，空数组清空选择", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId);
    store.addRow(sheetId);
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    if (rows === undefined || rows.length < 2) throw new Error("missing rows");
    const a = rows[0]?.rowId;
    const b = rows[1]?.rowId;
    if (a === undefined || b === undefined) throw new Error("missing rowId");
    store.setSelectedRowIds([a, b]);
    expect(useAppStore.getState().selectedRowIds).toEqual([a, b]);
    store.setSelectedRowIds([b]);
    expect(useAppStore.getState().selectedRowIds).toEqual([b]);
    store.setSelectedRowIds([]);
    expect(useAppStore.getState().selectedRowIds).toEqual([]);
  });
});

describe("row insert / batch actions", () => {
  beforeEach(() => {
    clearAllSheetRows();
  });

  it("insertRowAfter / insertRowBefore 插入空行并重编号", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId); // R1
    store.addRow(sheetId); // R2
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    if (rows === undefined || rows.length < 2) throw new Error("missing rows");
    const r1 = rows[0]?.rowId;
    if (r1 === undefined) throw new Error("missing rowId");
    store.insertRowAfter(sheetId, r1);
    expect(useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.order)).toEqual([1, 2, 3]);
    store.insertRowBefore(sheetId, r1);
    expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.name).toBe("");
  });

  it("moveSelectedRows 批量上移并保持顺序", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    for (let i = 0; i < 3; i += 1) store.addRow(sheetId);
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    if (rows === undefined || rows.length < 3) throw new Error("missing rows");
    const r1 = rows[0]?.rowId;
    const r2 = rows[1]?.rowId;
    if (r1 === undefined || r2 === undefined) throw new Error("missing rowId");
    store.setSelectedRowIds([r1, r2]);
    store.moveSelectedRows(sheetId, "up");
    // 选中块上移一位，表头无相邻非选中行时为 no-op
    expect(useAppStore.getState().workspace.sheets[0]?.rows).toHaveLength(3);
    store.moveSelectedRows(sheetId, "down");
    expect(useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.order)).toEqual([1, 2, 3]);
  });

  it("deleteSelectedRows 删除多行、清空选中并重编号", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    for (let i = 0; i < 3; i += 1) store.addRow(sheetId);
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    if (rows === undefined || rows.length < 3) throw new Error("missing rows");
    const r1 = rows[0]?.rowId;
    const r3 = rows[2]?.rowId;
    if (r1 === undefined || r3 === undefined) throw new Error("missing rowId");
    store.setSelectedRowIds([r1, r3]);
    store.deleteSelectedRows(sheetId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.rows).toHaveLength(1);
    expect(after.workspace.sheets[0]?.rows[0]?.order).toBe(1);
    expect(after.selectedRowIds).toEqual([]);
  });

  it("copySelectedRows 填充应用内剪贴板但不修改原表", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId);
    store.addRow(sheetId);
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    if (rows === undefined || rows.length < 2) throw new Error("missing rows");
    const r1 = rows[0]?.rowId;
    if (r1 === undefined) throw new Error("missing rowId");
    store.setSelectedRowIds([r1]);
    store.copySelectedRows(sheetId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.rows).toHaveLength(2);
    expect(after.clipboardPayload).toHaveLength(1);
  });

  it("cutSelectedRows 移除行并写入应用内剪贴板", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId);
    store.addRow(sheetId);
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    if (rows === undefined || rows.length < 2) throw new Error("missing rows");
    const r1 = rows[0]?.rowId;
    if (r1 === undefined) throw new Error("missing rowId");
    store.setSelectedRowIds([r1]);
    store.cutSelectedRows(sheetId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.rows).toHaveLength(1);
    expect(after.clipboardPayload).toHaveLength(1);
    expect(after.selectedRowIds).toEqual([]);
  });

  it("pasteRows 从应用内剪贴板在目标行后插入（无 host 时）", async () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId); // 空行
    store.addRow(sheetId); // 空行
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    if (rows === undefined || rows.length < 2) throw new Error("missing rows");
    const r1 = rows[0]?.rowId;
    if (r1 === undefined) throw new Error("missing rowId");
    store.setSelectedRowIds([r1]);
    store.copySelectedRows(sheetId); // 复制空行到应用内剪贴板
    await store.pasteRows(sheetId, r1);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.rows).toHaveLength(3);
    expect(after.workspace.sheets[0]?.rows.map((r) => r.order)).toEqual([1, 2, 3]);
  });

  it("不同类型表之间复制粘贴被拒", async () => {
    const store = useAppStore.getState();
    const coreSheetId = firstSheetId();
    store.addRow(coreSheetId); // 空行
    const rows = useAppStore.getState().workspace.sheets[0]?.rows;
    const r1 = rows?.[0]?.rowId;
    if (r1 === undefined) throw new Error("missing rowId");
    store.setSelectedRowIds([r1]);
    store.copySelectedRows(coreSheetId); // 复制到应用内剪贴板（来源=核心表）
    // 新建插件类型表并尝试粘贴：应被拒（目标表类型 != 来源表类型）。
    store.addSheet("example-plugin:holding-register");
    const pluginSheetId = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (pluginSheetId === undefined) throw new Error("missing plugin sheet");
    const pluginBeforeRows = useAppStore.getState().workspace.sheets[1]?.rows.length ?? 0;
    await store.pasteRows(pluginSheetId, null);
    const after = useAppStore.getState();
    // 新表自带默认行：粘贴被拒后行数不变。
    expect(after.workspace.sheets[1]?.rows).toHaveLength(pluginBeforeRows);
    expect(after.messages.at(-1)?.messageKey).toBe("messages.clipboardTypeMismatch");
    // 同类型表（核心→核心）不受影响：粘贴 1 行 → 默认行 +1。
    store.addSheet();
    const core2 = useAppStore.getState().workspace.sheets[2]?.sheetId;
    if (core2 === undefined) throw new Error("missing core2 sheet");
    const core2BeforeRows = useAppStore.getState().workspace.sheets[2]?.rows.length ?? 0;
    await store.pasteRows(core2, null);
    expect(useAppStore.getState().workspace.sheets[2]?.rows).toHaveLength(core2BeforeRows + 1);
  });
});

describe("updateRow 引用稳定性（性能：单行更新不重建其余表/行）", () => {
  beforeEach(() => {
    clearAllSheetRows();
  });

  it("只重建目标行所在 sheet 与目标行对象，其余 sheet/rows 引用保持不变", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addSheet(); // Sheet 2（默认行）
    store.addRow(sheetId); // Sheet1 R1
    store.addRow(sheetId); // Sheet1 R2
    const before = useAppStore.getState();
    const sheet1 = before.workspace.sheets[0];
    const sheet2 = before.workspace.sheets[1];
    if (sheet1 === undefined || sheet2 === undefined) throw new Error("missing sheets");
    const row1 = sheet1.rows[0];
    const row2 = sheet1.rows[1];
    if (row1 === undefined || row2 === undefined) throw new Error("missing rows");

    useAppStore.getState().updateRow(row1.rowId, (r) => ({
      ...r,
      name: "updated",
      updatedAt: Date.now(),
    }));

    const after = useAppStore.getState();
    // 未修改的表：sheet 对象与 rows 数组引用不变
    expect(after.workspace.sheets[1]).toBe(sheet2);
    // 目标行所在 sheet 是新对象，但未修改行引用不变
    expect(after.workspace.sheets[0]).not.toBe(sheet1);
    expect(after.workspace.sheets[0]?.rows[1]).toBe(row2);
    // 仅目标行对象变化且内容已更新
    expect(after.workspace.sheets[0]?.rows[0]).not.toBe(row1);
    expect(after.workspace.sheets[0]?.rows[0]?.name).toBe("updated");
    // updatedAt 推进（持久化语义不变）
    expect(after.workspace.updatedAt).toBeGreaterThanOrEqual(before.workspace.updatedAt);
    expect(after.workspace.sheets[0]?.updatedAt).toBeGreaterThanOrEqual(sheet1.updatedAt);
  });

  it("找不到目标行时不产生任何状态变更", () => {
    const before = useAppStore.getState();
    useAppStore.getState().updateRow("missing" as RowId, (r) => r);
    expect(useAppStore.getState().workspace).toBe(before.workspace);
  });

  it("updater 返回原行引用时不产生任何状态变更（轮询值未变短路，性能优化）", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId); // 默认表 R1
    const before = useAppStore.getState();
    const sheet = before.workspace.sheets[0];
    const row = sheet?.rows[0];
    if (sheet === undefined || row === undefined) throw new Error("missing row");
    // updater 返回同一引用：整条链（rows/sheet/workspace 重建、自动保存、轮询目标重建）短路。
    useAppStore.getState().updateRow(row.rowId, (r) => r);
    expect(useAppStore.getState().workspace).toBe(before.workspace);
    // 正常更新仍生效（回归保护）。
    useAppStore.getState().updateRow(row.rowId, (r) => ({
      ...r,
      name: "updated",
      updatedAt: Date.now(),
    }));
    expect(useAppStore.getState().workspace).not.toBe(before.workspace);
    expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.name).toBe("updated");
  });
});

describe("setLanguage", () => {
  it("更新 workspace.preferences.language 以随自动保存持久化", () => {
    expect(useAppStore.getState().workspace.preferences.language).toBe("en-US");
    useAppStore.getState().setLanguage("zh-CN");
    expect(useAppStore.getState().workspace.preferences.language).toBe("zh-CN");
    useAppStore.getState().setLanguage("en-US");
    expect(useAppStore.getState().workspace.preferences.language).toBe("en-US");
  });
});

describe("setConnectionSettings", () => {
  it("更新活动 profile 的全部持久化设置（端口参数 + 非端口参数），id 保持不变", () => {
    const before = useAppStore.getState().workspace.connectionProfiles[0];
    if (before === undefined) throw new Error("missing profile");

    useAppStore.getState().setConnectionSettings({
      protocol: "rtu",
      baudRate: 115200,
      dataBits: 7,
      stopBits: 2,
      parity: "even",
      flowControl: "rts-cts",
      requestTimeoutMs: 80,
      retryCount: 4,
    });

    const stored = useAppStore.getState().workspace.connectionProfiles[0];
    const profile = stored !== undefined && stored.protocol === "rtu" ? stored : undefined;
    // 端口参数被更新。
    expect(profile?.baudRate).toBe(115200);
    expect(profile?.dataBits).toBe(7);
    expect(profile?.stopBits).toBe(2);
    expect(profile?.parity).toBe("even");
    expect(profile?.flowControl).toBe("rts-cts");
    // 非端口参数被更新。
    expect(profile?.requestTimeoutMs).toBe(80);
    expect(profile?.retryCount).toBe(4);
    // id 保持不变。
    expect(profile?.id).toBe(before.id);
  });

  it("越界等非法值被拒绝，不写入工作区", () => {
    const profiles = structuredClone(useAppStore.getState().workspace.connectionProfiles);
    useAppStore.getState().setConnectionSettings({
      protocol: "rtu",
      baudRate: 115200,
      dataBits: 7,
      stopBits: 2,
      parity: "even",
      flowControl: "rts-cts",
      requestTimeoutMs: 999999,
      retryCount: 4,
    });
    // 越界 requestTimeoutMs（>1000，持久化 schema 上限）使校验失败，整个写入被拒绝。
    expect(useAppStore.getState().workspace.connectionProfiles).toEqual(profiles);
  });

  it("长超时档位（1000ms，2026-09-16 放宽后）可正常写回", () => {
    useAppStore.getState().setConnectionSettings({
      protocol: "rtu",
      baudRate: 115200,
      dataBits: 7,
      stopBits: 2,
      parity: "even",
      flowControl: "rts-cts",
      requestTimeoutMs: 1000,
      retryCount: 4,
    });
    const stored = useAppStore.getState().workspace.connectionProfiles[0];
    expect(
      stored !== undefined && stored.protocol === "rtu" ? stored.requestTimeoutMs : undefined,
    ).toBe(1000);
  });
});

describe("setSheetSlaveAddress", () => {
  it.each([-1, 256, 1.5, NaN, Infinity])(
    "rejects invalid address %s without changing state",
    (address) => {
      const before = useAppStore.getState();
      before.setSheetSlaveAddress(firstSheetId(), address);
      expect(useAppStore.getState()).toBe(before);
    },
  );

  it("keeps the same state and history when selecting the current address", () => {
    const id = firstSheetId();
    useAppStore.getState().setSheetSlaveAddress(id, 7);
    const before = useAppStore.getState();
    before.setSheetSlaveAddress(id, 7);
    expect(useAppStore.getState()).toBe(before);
    before.undo();
    expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(1);
  });

  it.each([0, 255])("accepts boundary address %s", (address) => {
    useAppStore.getState().setSheetSlaveAddress(firstSheetId(), address);
    expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(address);
  });

  it("sets the sheet-level slave address independently per sheet", () => {
    const firstId = useAppStore.getState().workspace.sheets[0]?.sheetId;
    if (firstId === undefined) throw new Error("missing first sheet");
    expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(1);

    useAppStore.getState().setSheetSlaveAddress(firstId, 7);
    expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(7);

    // 新建表默认 1，且每表独立互不影响。
    useAppStore.getState().addSheet();
    const secondId = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (secondId === undefined) throw new Error("missing second sheet");
    expect(useAppStore.getState().workspace.sheets[1]?.slaveAddress).toBe(1);
    useAppStore.getState().setSheetSlaveAddress(secondId, 9);
    expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(7);
    expect(useAppStore.getState().workspace.sheets[1]?.slaveAddress).toBe(9);
  });
});

describe("row 状态点 actions", () => {
  function timeoutResult() {
    return fail(
      createMamepError({
        code: "REQUEST_TIMEOUT",
        category: "timeout",
        userMessageKey: "errors.requestTimeout",
        technicalMessage: "timeout",
      }),
    );
  }

  it("recordManualResult：读取失败写失败态(detail=code)并清成功点", () => {
    const store = useAppStore.getState();
    store.recordManualResult("r1" as RowId, ok(1), "read");
    expect(useAppStore.getState().rowSuccess["r1" as RowId]).toEqual({
      kind: "read",
    });
    store.recordManualResult("r1" as RowId, timeoutResult(), "read");
    const state = useAppStore.getState();
    expect(state.rowResults["r1" as RowId]).toEqual({
      manualRead: true,
      messageKey: "errors.requestTimeout",
      detail: "REQUEST_TIMEOUT",
    });
    expect(state.rowSuccess["r1" as RowId]).toBeUndefined();
  });

  it("recordManualResult：写入成功(no-verify)写成功点(kind=write)", () => {
    const store = useAppStore.getState();
    store.recordManualResult("r1" as RowId, ok({ kind: "write-succeeded-no-verify" }), "write", {
      writeOutcome: { kind: "write-succeeded-no-verify" },
    });
    expect(useAppStore.getState().rowSuccess["r1" as RowId]).toEqual({
      kind: "write",
    });
  });

  it("recordPollResult：轮询失败写失败态(detail=null)，幂等不触发状态更新", () => {
    const store = useAppStore.getState();
    store.recordPollResult("r1" as RowId, timeoutResult());
    expect(useAppStore.getState().rowResults["r1" as RowId]).toEqual({
      messageKey: "errors.requestTimeout",
      detail: null,
    });
    expect(useAppStore.getState().pollingOutcomes["r1" as RowId]).toBe("failure");
    // 同因子失败再次写入：rowResults 引用不变（zustand 零更新）。
    const before = useAppStore.getState().rowResults;
    const outcomesBefore = useAppStore.getState().pollingOutcomes;
    store.recordPollResult("r1" as RowId, timeoutResult());
    expect(useAppStore.getState().rowResults).toBe(before);
    expect(useAppStore.getState().pollingOutcomes).toBe(outcomesBefore);
  });

  it("recordPollResult：轮询成功清除失败态与编辑完成态", () => {
    const store = useAppStore.getState();
    store.recordPollResult("r1" as RowId, timeoutResult());
    store.recordRowEdit("r1" as RowId, "100", "200");
    store.recordPollResult("r1" as RowId, ok(42));
    const state = useAppStore.getState();
    expect(state.rowResults["r1" as RowId]).toBeUndefined();
    expect(state.rowDirty["r1" as RowId]).toBeUndefined();
    expect(state.pollingOutcomes["r1" as RowId]).toBe("success");
  });

  it("setPollingEnabled：切换 WP 时清除上一轮轮询结果，重新进入等待态", () => {
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (row === undefined) throw new Error("missing row");
    useAppStore.setState({
      pollingOutcomes: { [row.rowId]: "failure" },
    });

    useAppStore.getState().setPollingEnabled(row.rowId, true);

    expect(useAppStore.getState().pollingOutcomes[row.rowId]).toBeUndefined();
  });

  it("recordRowEdit：值变化置编辑完成态并覆盖成功点", () => {
    const store = useAppStore.getState();
    store.recordManualResult("r1" as RowId, ok(1), "read");
    store.recordRowEdit("r1" as RowId, "100", "200");
    const state = useAppStore.getState();
    expect(state.rowDirty["r1" as RowId]).toBe(true);
    expect(state.rowSuccess["r1" as RowId]).toBeUndefined();
  });

  it("recordRowEdit：编辑回原值清除编辑完成态", () => {
    const store = useAppStore.getState();
    store.recordRowEdit("r1" as RowId, "100", "200");
    store.recordRowEdit("r1" as RowId, "200", "200");
    expect(useAppStore.getState().rowDirty["r1" as RowId]).toBeUndefined();
  });
});
