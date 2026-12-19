import { beforeEach, describe, expect, it } from "vitest";
import { type DataType, type RegisterRow, type RowId, type SheetId } from "@mamep2026/domain";
import { useAppStore } from "./app-store";
import { buildTreeRows } from "../features/register-table/rows/tree-rows";
import { firstSheetId, resetWorkspace } from "./app-store.test-utils";

beforeEach(resetWorkspace);

describe("commitRowAddress radix", () => {
  it("uses the plugin table's word spacing and blocks a previous target after invalid input", () => {
    const store = useAppStore.getState();
    const layout = { bits: 32, stride: 2 } as const;
    store.addSheet("example:wide", "Wide", layout);
    const sheet = useAppStore.getState().workspace.sheets.at(-1);
    const first = sheet?.rows[0];
    if (!sheet || !first) throw new Error("Missing new sheet");
    store.setSheetRegisterRadix(sheet.sheetId, "hex");
    const result = store.commitRowAddress(first.rowId, "fffe-10000");
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.addressDraft).toBe("0000FFFE-00010000");
    const tree = buildTreeRows([result.value], sheet.addressLayout);
    expect(tree).toMatchObject({
      ok: true,
      value: [
        {
          children: [
            { __virtualChild: { address: 0xfffe } },
            { __virtualChild: { address: 0x10000 } },
          ],
        },
      ],
    });
    expect(store.commitRowAddress(first.rowId, "100000000").ok).toBe(false);
    expect(rowInSheet(sheet.sheetId)).toMatchObject({
      addressDraft: "100000000",
      addressValue: null,
    });
  });

  function rowInSheet(sheetId: SheetId) {
    const sheet = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === sheetId);
    if (sheet === undefined) throw new Error("missing sheet");
    return sheet.rows[0];
  }

  it("DEC 表把 '31' 解析为十进制 31，draft 保留 '31'", () => {
    const store = useAppStore.getState();
    const id = firstSheetId();
    store.addRow(id);
    const row = rowInSheet(id);
    if (row === undefined) throw new Error("missing row");
    const result = useAppStore.getState().commitRowAddress(row.rowId, "31");
    expect(result.ok).toBe(true);
    const updated = rowInSheet(id);
    expect(updated?.addressValue?.value).toBe(31);
    expect(updated?.addressDraft).toBe("31");
  });

  it("DEC 表拒绝十六进制字符（'1F' 报非法字符）", () => {
    const store = useAppStore.getState();
    const id = firstSheetId();
    store.addRow(id);
    const row = rowInSheet(id);
    if (row === undefined) throw new Error("missing row");
    const result = useAppStore.getState().commitRowAddress(row.rowId, "1F");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("ADDRESS_INVALID_CHARACTERS");
  });

  it("HEX 表把 '1f' 解析为 0x1F 并归一化为 '001F'", () => {
    const store = useAppStore.getState();
    const id = firstSheetId();
    store.setSheetRegisterRadix(id, "hex");
    store.addRow(id);
    const row = rowInSheet(id);
    if (row === undefined) throw new Error("missing row");
    const result = useAppStore.getState().commitRowAddress(row.rowId, "1f");
    expect(result.ok).toBe(true);
    const updated = rowInSheet(id);
    expect(updated?.addressValue?.value).toBe(0x1f);
    expect(updated?.addressDraft).toBe("001F");
  });

  it("两表各自按自身 radix 解析，互不影响", () => {
    const store = useAppStore.getState();
    const decSheet = firstSheetId();
    store.addSheet(); // Sheet 2
    const hexSheet = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (hexSheet === undefined) throw new Error("missing second sheet");
    store.setSheetRegisterRadix(hexSheet, "hex");
    store.addRow(decSheet);
    store.addRow(hexSheet);
    const decRow = rowInSheet(decSheet);
    const hexRow = rowInSheet(hexSheet);
    if (decRow === undefined || hexRow === undefined) throw new Error("missing row");
    useAppStore.getState().commitRowAddress(decRow.rowId, "10");
    useAppStore.getState().commitRowAddress(hexRow.rowId, "10");
    const sheets = useAppStore.getState().workspace.sheets;
    const dec = sheets.find((s) => s.sheetId === decSheet);
    const hex = sheets.find((s) => s.sheetId === hexSheet);
    expect(dec?.rows[0]?.addressValue?.value).toBe(10);
    expect(dec?.rows[0]?.addressDraft).toBe("10");
    expect(hex?.rows[0]?.addressValue?.value).toBe(0x10);
    expect(hex?.rows[0]?.addressDraft).toBe("0010");
  });
});

describe("commitChildCellText / setChildMeta（范围行子行可编辑化，2026-08-27）", () => {
  function rangeRowId(): RowId {
    const store = useAppStore.getState();
    const id = firstSheetId();
    store.addRow(id);
    const sheet = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === id);
    const row = sheet?.rows[0];
    if (row === undefined) throw new Error("missing row");
    store.commitRowAddress(row.rowId, "1000-1001");
    return row.rowId;
  }

  function rowOf(rowId: RowId) {
    return useAppStore
      .getState()
      .workspace.sheets.flatMap((s) => s.rows)
      .find((r) => r.rowId === rowId);
  }

  it("commitChildCellText 回写父行 registerValues[i] 并重算组合文本", () => {
    const rowId = rangeRowId();
    const result = useAppStore.getState().commitChildCellText(rowId, 0, "12");
    expect(result.ok).toBe(true);
    const row = rowOf(rowId);
    expect(row?.registerValues?.map((v) => v.value)).toEqual([0x12, 0]);
    expect(row?.cellText).toBe("0012 0000");
    expect(row?.registers).toHaveLength(2);
  });

  it("commitChildCellText 按子行自身 dataType 解析（Type 列独立生效）", () => {
    const rowId = rangeRowId();
    useAppStore.getState().setChildMeta(rowId, 0, { dataType: "unsigned" });
    const result = useAppStore.getState().commitChildCellText(rowId, 0, "300");
    expect(result.ok).toBe(true);
    const row = rowOf(rowId);
    expect(row?.registerValues?.[0]?.value).toBe(300);
    // 父行组合文本仍按父行 dataType（hex）格式化。
    expect(row?.cellText).toBe("012C 0000");
  });

  it("commitChildCellText 非法值失败且不改父行", () => {
    const rowId = rangeRowId();
    const before = rowOf(rowId);
    const result = useAppStore.getState().commitChildCellText(rowId, 0, "zz");
    expect(result.ok).toBe(false);
    const after = rowOf(rowId);
    expect(after?.registerValues).toEqual(before?.registerValues);
  });

  it("setChildMeta 更新子行元数据且不碰值", () => {
    const rowId = rangeRowId();
    useAppStore.getState().setChildMeta(rowId, 1, {
      name: "Lo",
      comment: "low",
      dataType: "signed",
    });
    const row = rowOf(rowId);
    expect(row?.registers?.[1]).toEqual({
      name: "Lo",
      comment: "low",
      dataType: "signed",
    });
    expect(row?.registers?.[0]).toEqual({
      name: "",
      comment: "",
      dataType: "hex",
    });
  });
});

describe("位明细动作", () => {
  function binaryRowId(): RowId {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId);
    const row = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === sheetId)?.rows[0];
    if (row === undefined) throw new Error("missing row");
    store.setRowDataType(row.rowId, "binary");
    // 建行/改 Type 本身就是可撤销编辑：先清空，保证后续断言只反映被测动作。
    useAppStore.setState({ undoStack: [], redoStack: [] });
    return row.rowId;
  }

  function rowOf(rowId: RowId) {
    return useAppStore
      .getState()
      .workspace.sheets.flatMap((s) => s.rows)
      .find((r) => r.rowId === rowId);
  }

  beforeEach(() => {
    useAppStore.setState({ undoStack: [], redoStack: [] });
  });

  it("setRegisterBitValue 只改当前值（不入撤销栈）", () => {
    const rowId = binaryRowId();
    useAppStore.getState().setRegisterBitValue(rowId, 0, 3, 1);
    const row = rowOf(rowId);
    expect(row?.registerValues?.[0]?.value).toBe(0x0008);
    expect(row?.cellText).toBe("00000000 00001000");
    // 位值=当前值变更（与 Data 编辑一致）：不入撤销栈。
    expect(useAppStore.getState().undoStack).toHaveLength(0);
  });

  it("setRegisterBitValue 对范围行按寄存器序号写入对应寄存器", () => {
    const store = useAppStore.getState();
    const sheetId = firstSheetId();
    store.addRow(sheetId);
    const row = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === sheetId)?.rows[0];
    if (row === undefined) throw new Error("missing row");
    store.commitRowAddress(row.rowId, "1000-1001");
    store.setRowDataType(row.rowId, "binary");
    useAppStore.setState({ undoStack: [], redoStack: [] });

    // 第 2 个寄存器（registerIndex=1）置 bit0。
    useAppStore.getState().setRegisterBitValue(row.rowId, 1, 0, 1);
    const updated = rowOf(row.rowId);
    expect(updated?.registerValues?.map((v) => v.value)).toEqual([0, 1]);
    expect(updated?.cellText).toBe("00000000 00000000 00000000 00000001");
  });

  it("setBitName 写入位名称并入撤销栈（与位注释对称）", () => {
    const rowId = binaryRowId();
    useAppStore.getState().setBitName(rowId, 0, 15, "Alarm bit");
    expect(rowOf(rowId)?.bitNames?.[0]?.[15]).toBe("Alarm bit");
    expect(useAppStore.getState().undoStack).toHaveLength(1);
    useAppStore.getState().undo();
    expect(rowOf(rowId)?.bitNames).toBeNull();
  });

  it("setBitComment 写入位注释并入撤销栈（撤销回退注释、保留当前值）", () => {
    const rowId = binaryRowId();
    useAppStore.getState().setRegisterBitValue(rowId, 0, 3, 1);
    useAppStore.getState().setBitComment(rowId, 0, 3, "motor on");
    expect(rowOf(rowId)?.bitComments?.[0]?.[3]).toBe("motor on");
    expect(useAppStore.getState().undoStack).toHaveLength(1);
    useAppStore.getState().undo();
    const row = rowOf(rowId);
    expect(row?.bitComments).toBeNull();
    // §24.4：读值/当前值不回退。
    expect(row?.registerValues?.[0]?.value).toBe(0x0008);
  });
});

describe("setRowDataType（Type/Scale 切换即时刷新显示）", () => {
  function addRowWithText(dataType: DataType, cellText: string, registerCount = 1): RegisterRow {
    const sheetId = firstSheetId();
    useAppStore.getState().addRow(sheetId);
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (row === undefined) throw new Error("missing row");
    useAppStore.getState().updateRow(row.rowId, (r) => ({
      ...r,
      dataType,
      cellText,
      registerCount,
      registerValues: [{ value: 0x00ab }],
    }));
    const updated = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (updated === undefined) throw new Error("missing updated row");
    return updated;
  }

  function rowOf(rowId: RowId): RegisterRow | undefined {
    return useAppStore
      .getState()
      .workspace.sheets.flatMap((s) => s.rows)
      .find((r) => r.rowId === rowId);
  }

  it("切换 Type 按新 Type 重新显示同一数值，原始值不变", () => {
    useAppStore.setState({ rowDirty: {}, rowSuccess: {}, rowResults: {} });
    const row = addRowWithText("hex", "00AB");
    useAppStore.getState().setRowDataType(row.rowId, "unsigned");
    const updated = rowOf(row.rowId);
    expect(updated?.dataType).toBe("unsigned");
    expect(updated?.cellText).toBe("171");
    // 原始值不变（未按新进制重解释文本）。
    expect(updated?.registerValues?.[0]?.value).toBe(0x00ab);
    // 刷新不算编辑：不置脏标记/编辑完成态。
    expect(useAppStore.getState().rowDirty[row.rowId]).toBeUndefined();
    expect(useAppStore.getState().rowSuccess[row.rowId]).toBeUndefined();
  });

  it("关键反例：unsigned 171 切 hex 得 00AB（不得重解释为 0171）", () => {
    const row = addRowWithText("unsigned", "171");
    useAppStore.getState().setRowDataType(row.rowId, "hex");
    expect(rowOf(row.rowId)?.cellText).toBe("00AB");
  });

  it("范围行按组合类型刷新", () => {
    const row = addRowWithText("hex", "1111 2222", 2);
    useAppStore.getState().setRowDataType(row.rowId, "unsigned");
    expect(rowOf(row.rowId)?.cellText).toBe("286335522");
  });

  it("空文本 / 解析失败：保留原文，仅切换类型", () => {
    const emptyRow = addRowWithText("hex", "");
    useAppStore.getState().setRowDataType(emptyRow.rowId, "signed");
    expect(rowOf(emptyRow.rowId)?.cellText).toBe("");
    expect(rowOf(emptyRow.rowId)?.dataType).toBe("signed");

    const badRow = addRowWithText("unsigned", "zz");
    useAppStore.getState().setRowDataType(badRow.rowId, "hex");
    expect(rowOf(badRow.rowId)?.cellText).toBe("zz");
    expect(rowOf(badRow.rowId)?.dataType).toBe("hex");
  });

  it("撤销单步：一次 Ctrl+Z 同时回退类型与刷新后的文本", () => {
    useAppStore.setState({ undoStack: [], redoStack: [] });
    const row = addRowWithText("hex", "00AB");
    useAppStore.setState({ undoStack: [], redoStack: [] });
    useAppStore.getState().setRowDataType(row.rowId, "unsigned");
    expect(useAppStore.getState().undoStack).toHaveLength(1);
    useAppStore.getState().undo();
    expect(rowOf(row.rowId)?.dataType).toBe("hex");
    expect(rowOf(row.rowId)?.cellText).toBe("00AB");
  });
});

describe("setSheetColumnWidths", () => {
  it("只修改目标表的 columnWidths，不影响其他表（每表独立不共享）", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const first = firstSheetId();
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second sheet");
    useAppStore.getState().setSheetColumnWidths(first, { name: 210 });
    const after = useAppStore.getState().workspace.sheets;
    expect(after[0]?.columnWidths).toEqual({ name: 210 });
    expect(after[1]?.columnWidths).toEqual({});
    expect(after.find((s) => s.sheetId === second)?.columnWidths).toEqual({});
  });

  it("可重置为 {}（回到默认列宽，仅影响本表）", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const first = firstSheetId();
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second sheet");
    useAppStore.getState().setSheetColumnWidths(first, {
      name: 210,
      data: 300,
    });
    useAppStore.getState().setSheetColumnWidths(first, {});
    const after = useAppStore.getState().workspace.sheets;
    expect(after[0]?.columnWidths).toEqual({});
    expect(after.find((s) => s.sheetId === second)?.columnWidths).toEqual({});
  });
});

describe("setSheetColumnOrder", () => {
  it("只修改目标表的 columnOrder，不影响其他表（每表独立不共享）", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const first = firstSheetId();
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second sheet");
    useAppStore.getState().setSheetColumnOrder(first, ["data", "name"]);
    const after = useAppStore.getState().workspace.sheets;
    expect(after[0]?.columnOrder).toEqual(["data", "name"]);
    expect(after[1]?.columnOrder).toBeNull();
    expect(after.find((s) => s.sheetId === second)?.columnOrder).toBeNull();
  });

  it("可重置为 null（回到默认顺序）", () => {
    const store = useAppStore.getState();
    const first = firstSheetId();
    store.setSheetColumnOrder(first, ["data", "name"]);
    store.setSheetColumnOrder(first, null);
    expect(useAppStore.getState().workspace.sheets[0]?.columnOrder).toBeNull();
  });
});

describe("duplicateSheet radix inheritance", () => {
  it("副本继承源表的 registerRadix 与 columnWidths", () => {
    const store = useAppStore.getState();
    const sourceId = firstSheetId();
    store.setSheetRegisterRadix(sourceId, "hex");
    store.setSheetColumnWidths(sourceId, { name: 210 });
    store.duplicateSheet(sourceId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.registerRadix).toBe("hex");
    expect(after.workspace.sheets[1]?.registerRadix).toBe("hex");
    expect(after.workspace.sheets[0]?.columnWidths).toEqual({ name: 210 });
    expect(after.workspace.sheets[1]?.columnWidths).toEqual({ name: 210 });
  });

  it("副本继承源表的 columnOrder", () => {
    const store = useAppStore.getState();
    const sourceId = firstSheetId();
    store.setSheetColumnOrder(sourceId, ["data", "name", "no"]);
    store.duplicateSheet(sourceId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.columnOrder).toEqual(["data", "name", "no"]);
    expect(after.workspace.sheets[1]?.columnOrder).toEqual(["data", "name", "no"]);
  });
});
