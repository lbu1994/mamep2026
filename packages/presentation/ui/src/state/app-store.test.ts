import { makeHost } from "../test/make-app-host";
import { RegisterAddress } from "@mamep2026/domain";
import type { TraceWindowSample } from "./app-store";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyWorkspace,
  createMamepError,
  defaultConfig,
  fail,
  ok,
  type DataType,
  type RegisterRow,
  type RowId,
  type SheetId,
} from "@mamep2026/domain";
import { useAppStore } from "./app-store";
import { initI18n } from "../i18n";
import { buildTreeRows, type VirtualChildRow } from "../features/register-table/rows/tree-rows";

beforeEach(() => {
  useAppStore.setState({
    workspace: createEmptyWorkspace(),
    loaded: true,
    connectionState: "disconnected",
    activeSheetId: null,
    pendingDeleteSheetId: null,
    workspaceImportDraft: null,
    pollingOutcomes: {},
  });
});

function sheetNames(): string[] {
  return useAppStore.getState().workspace.sheets.map((s) => s.name);
}

describe("setWorkspace 失效指向兜底（2026-09-17：刷新/导入后首帧不得落到空态）", () => {
  beforeEach(() => {
    // setWorkspace 会同步界面语言（applyLanguage），需先初始化 i18n。
    initI18n();
  });

  it("activeSheetId 指向未打开的表 → 回退首个打开的表", () => {
    const base = createEmptyWorkspace();
    const openSheet = base.sheets[0]!;
    const closedSheet = {
      ...openSheet,
      sheetId: "sheet-closed" as SheetId,
      name: "Closed",
      open: false,
    };

    useAppStore.getState().setWorkspace({
      ...base,
      sheets: [openSheet, closedSheet],
      activeSheetId: closedSheet.sheetId,
    });

    expect(useAppStore.getState().workspace.activeSheetId).toBe(
      openSheet.sheetId,
    );
  });

  it("activeSheetId 指向不存在的表 → 回退首个打开的表", () => {
    const base = createEmptyWorkspace();
    useAppStore.getState().setWorkspace({
      ...base,
      activeSheetId: "sheet-missing" as SheetId,
    });

    expect(useAppStore.getState().workspace.activeSheetId).toBe(
      base.sheets[0]!.sheetId,
    );
  });

  it("清空会话态 activeSheetId（避免导入后残留旧表指针）", () => {
    useAppStore.setState({ activeSheetId: "sheet-old" as SheetId });

    useAppStore.getState().setWorkspace(createEmptyWorkspace());

    expect(useAppStore.getState().activeSheetId).toBeNull();
  });

  it("activeSheetId 有效时不新建工作区对象（不产生多余的自动保存）", () => {
    const base = createEmptyWorkspace();
    useAppStore.getState().setWorkspace(base);

    expect(useAppStore.getState().workspace).toBe(base);
  });
});

function firstSheetId(): SheetId {
  const sheet = useAppStore.getState().workspace.sheets[0];
  if (sheet === undefined) throw new Error("missing sheet");
  return sheet.sheetId;
}

/** 清空所有表的行：默认表现在自带 defaultRowCount 行，行操作用例需在受控状态下验证。 */
function clearAllSheetRows(): void {
  useAppStore.setState((state) => ({
    workspace: {
      ...state.workspace,
      sheets: state.workspace.sheets.map((sheet) => ({
        ...sheet,
        rows: [],
      })),
      updatedAt: Date.now(),
    },
  }));
}

describe("addSheet 的布局默认类型", () => {
  it("按 addressLayout.defaultDataType 初始化默认行与后续新增行", () => {
    useAppStore.getState().addSheet("vendor:registers", "Vendor", {
      bits: 16,
      stride: 1,
      defaultDataType: "unsigned",
    });
    const sheets = useAppStore.getState().workspace.sheets;
    const sheet = sheets[sheets.length - 1];
    if (sheet === undefined) throw new Error("missing sheet");
    expect(sheet.rows.length).toBeGreaterThan(0);
    expect(sheet.rows.every((row) => row.dataType === "unsigned")).toBe(true);

    useAppStore.getState().addRow(sheet.sheetId);
    const updated = useAppStore
      .getState()
      .workspace.sheets.find((candidate) => candidate.sheetId === sheet.sheetId);
    expect(updated?.rows.every((row) => row.dataType === "unsigned")).toBe(true);
  });
});

describe("moveSheetTo", () => {
  it("把表格移动到目标位置并重编号 order", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    store.addSheet(); // Sheet 3
    useAppStore.getState().moveSheetTo(firstSheetId(), 2);
    expect(sheetNames()).toEqual([
      "HOLDING REGISTERS Sheet 2",
      "HOLDING REGISTERS Sheet 3",
      "HOLDING REGISTERS Sheet 1",
    ]);
    expect(useAppStore.getState().workspace.sheets.map((s) => s.order)).toEqual(
      [0, 1, 2],
    );
  });

  it("越界目标收敛到合法位置", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const sheets = useAppStore.getState().workspace.sheets;
    const last = sheets[sheets.length - 1];
    if (last === undefined) throw new Error("missing sheet");
    useAppStore.getState().moveSheetTo(last.sheetId, 99);
    expect(sheetNames()).toEqual([
      "HOLDING REGISTERS Sheet 1",
      "HOLDING REGISTERS Sheet 2",
    ]);
    useAppStore.getState().moveSheetTo(last.sheetId, -3);
    expect(sheetNames()).toEqual([
      "HOLDING REGISTERS Sheet 2",
      "HOLDING REGISTERS Sheet 1",
    ]);
  });

  it("无效 sheetId 不改变状态", () => {
    useAppStore.getState().moveSheetTo("missing" as SheetId, 0);
    expect(sheetNames()).toEqual(["HOLDING REGISTERS Sheet 1"]);
  });
});

describe("duplicateSheet", () => {
  it("副本插入源表之后、命名带 Copy 并自动激活", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const sourceId = firstSheetId();
    useAppStore.getState().duplicateSheet(sourceId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets.map((s) => s.name)).toEqual([
      "HOLDING REGISTERS Sheet 1",
      "HOLDING REGISTERS Sheet 1 Copy",
      "HOLDING REGISTERS Sheet 2",
    ]);
    expect(after.activeSheetId).toBe(after.workspace.sheets[1]?.sheetId);
    expect(after.workspace.activeSheetId).toBe(
      after.workspace.sheets[1]?.sheetId,
    );
  });

  it("副本行使用新 rowId 且关闭轮询/追踪", () => {
    const store = useAppStore.getState();
    clearAllSheetRows();
    const sourceId = firstSheetId();
    store.addRow(sourceId);
    const source = useAppStore.getState().workspace.sheets[0];
    if (source === undefined) throw new Error("missing source");
    useAppStore.getState().duplicateSheet(sourceId);
    const after = useAppStore.getState();
    const copy = after.workspace.sheets[1];
    if (copy === undefined) throw new Error("missing copy");
    expect(copy.rows).toHaveLength(1);
    expect(copy.rows[0]?.rowId).not.toBe(source.rows[0]?.rowId);
    expect(copy.rows[0]?.pollingEnabled).toBe(false);
    expect(copy.rows[0]).not.toHaveProperty("traceEnabled");
  });
});

describe("addSheet 默认行", () => {
  it("新建表默认生成 defaultRowCount 个空行", () => {
    const store = useAppStore.getState();
    store.addSheet();
    const sheet = useAppStore.getState().workspace.sheets[1];
    if (sheet === undefined) throw new Error("missing sheet");
    expect(sheet.rows).toHaveLength(
      defaultConfig.registerTable.defaultRowCount,
    );
  });
});

describe("closeSheet", () => {
  it("关闭一张表：保留在工作区、open=false、数据不丢", () => {
    const store = useAppStore.getState();
    clearAllSheetRows();
    const target = firstSheetId();
    store.addRow(target);
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (row === undefined) throw new Error("missing row");
    useAppStore.getState().closeSheet(target);
    const after = useAppStore.getState();
    expect(after.workspace.sheets).toHaveLength(1);
    expect(after.workspace.sheets[0]?.open).toBe(false);
    expect(after.workspace.sheets[0]?.rows[0]?.rowId).toBe(row.rowId);
  });

  it("关闭当前活动表后激活下一个仍打开的表", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    store.addSheet(); // Sheet 3
    const first = firstSheetId();
    // 先把活动表切到 first，再关闭它。
    useAppStore.getState().setActiveSheetId(first);
    useAppStore.getState().closeSheet(first);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.open).toBe(false);
    expect(after.activeSheetId).toBe(after.workspace.sheets[1]?.sheetId);
    expect(after.workspace.activeSheetId).toBe(
      after.workspace.sheets[1]?.sheetId,
    );
  });

  it("关闭所有表后活动表置空，表仍全部保留", () => {
    const store = useAppStore.getState();
    const first = firstSheetId();
    store.addSheet(); // Sheet 2
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second");
    useAppStore.getState().closeSheet(first);
    useAppStore.getState().closeSheet(second);
    const after = useAppStore.getState();
    expect(after.workspace.sheets).toHaveLength(2);
    expect(after.workspace.sheets.every((s) => s.open === false)).toBe(true);
    expect(after.activeSheetId).toBeNull();
    expect(after.workspace.activeSheetId).toBeNull();
  });

  it("已关闭的表再次关闭无副作用（updatedAt 不变）", () => {
    const first = firstSheetId();
    useAppStore.getState().closeSheet(first);
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().closeSheet(first);
    expect(useAppStore.getState().workspace.updatedAt).toBe(before);
  });
});

describe("openSheet", () => {
  it("重新打开已关闭的表并设为活动表", () => {
    const first = firstSheetId();
    useAppStore.getState().closeSheet(first);
    expect(useAppStore.getState().workspace.sheets[0]?.open).toBe(false);
    useAppStore.getState().openSheet(first);
    const after = useAppStore.getState();
    expect(after.workspace.sheets[0]?.open).toBe(true);
    expect(after.activeSheetId).toBe(first);
    expect(after.workspace.activeSheetId).toBe(first);
  });

  it("已打开的表仅切换为活动表", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const first = firstSheetId();
    useAppStore.getState().openSheet(first);
    const after = useAppStore.getState();
    expect(after.workspace.sheets.every((s) => s.open === true)).toBe(true);
    expect(after.activeSheetId).toBe(first);
  });

  it("无效 sheetId 无副作用", () => {
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().openSheet("missing" as SheetId);
    expect(useAppStore.getState().workspace.updatedAt).toBe(before);
  });
});

describe("deleteSheet", () => {
  it("真正删除表：从工作区移除并激活剩余表", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const first = firstSheetId();
    useAppStore.getState().deleteSheet(first);
    const after = useAppStore.getState();
    expect(after.workspace.sheets.map((s) => s.name)).toEqual([
      "HOLDING REGISTERS Sheet 2",
    ]);
    expect(after.activeSheetId).toBe(after.workspace.sheets[0]?.sheetId);
  });

  it("删除唯一表后重建默认空表", () => {
    const store = useAppStore.getState();
    store.deleteSheet(firstSheetId());
    const after = useAppStore.getState();
    expect(after.workspace.sheets).toHaveLength(1);
    expect(after.workspace.sheets[0]?.name).toBe("HOLDING REGISTERS Sheet 2");
    expect(after.workspace.sheets[0]?.rows).toHaveLength(
      defaultConfig.registerTable.defaultRowCount,
    );
    expect(after.workspace.sheets[0]?.open).toBe(true);
    expect(after.activeSheetId).toBe(after.workspace.sheets[0]?.sheetId);
  });
});

describe("closeOtherSheets", () => {
  it("非破坏性关闭除目标外全部：其他表 open=false、目标保留并激活，order 不变", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    store.addSheet(); // Sheet 3
    const sheets = useAppStore.getState().workspace.sheets;
    const target = sheets[1];
    if (target === undefined) throw new Error("missing target");
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().closeOtherSheets(target.sheetId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets).toHaveLength(3);
    expect(after.workspace.sheets.map((s) => s.open)).toEqual([
      false,
      true,
      false,
    ]);
    expect(after.activeSheetId).toBe(target.sheetId);
    expect(after.workspace.activeSheetId).toBe(target.sheetId);
    expect(after.workspace.sheets.map((s) => s.order)).toEqual([0, 1, 2]);
    expect(after.workspace.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it("目标为唯一表时操作无副作用（updatedAt 不变）", () => {
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().closeOtherSheets(firstSheetId());
    const after = useAppStore.getState();
    expect(after.workspace.sheets).toHaveLength(1);
    expect(after.workspace.sheets[0]?.name).toBe("HOLDING REGISTERS Sheet 1");
    expect(after.workspace.sheets[0]?.open).toBe(true);
    expect(after.activeSheetId).toBeNull();
    expect(after.workspace.updatedAt).toBe(before);
  });

  it("无效 sheetId 无副作用", () => {
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().closeOtherSheets("missing" as SheetId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets).toHaveLength(1);
    expect(after.workspace.updatedAt).toBe(before);
  });

  it("不影响被关闭表的数据（仍保留在工作区）", () => {
    const store = useAppStore.getState();
    clearAllSheetRows();
    const target = firstSheetId();
    store.addRow(target);
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (row === undefined) throw new Error("missing row");
    store.addSheet(); // Sheet 2（将被关闭，自带默认行）
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second");
    // 清空新表默认行后添加一行，便于验证数据保留。
    useAppStore.setState((state) => ({
      workspace: {
        ...state.workspace,
        sheets: state.workspace.sheets.map((sheet) =>
          sheet.sheetId === second ? { ...sheet, rows: [] } : sheet,
        ),
      },
    }));
    store.addRow(second);
    useAppStore.getState().closeOtherSheets(target);
    const after = useAppStore.getState();
    const kept = after.workspace.sheets[0];
    if (kept === undefined) throw new Error("missing kept sheet");
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0]?.rowId).toBe(row.rowId);
    // 被关闭的表仍在工作区且数据保留。
    expect(after.workspace.sheets[1]?.open).toBe(false);
    expect(after.workspace.sheets[1]?.rows).toHaveLength(1);
  });
});

describe("closeSheetsToRight", () => {
  it("非破坏性关闭目标右侧的表，左侧与目标保留且目标激活", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    store.addSheet(); // Sheet 3
    const sheets = useAppStore.getState().workspace.sheets;
    const target = sheets[1];
    if (target === undefined) throw new Error("missing target");
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().closeSheetsToRight(target.sheetId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets.map((s) => s.open)).toEqual([
      true,
      true,
      false,
    ]);
    expect(after.activeSheetId).toBe(target.sheetId);
    expect(after.workspace.activeSheetId).toBe(target.sheetId);
    expect(after.workspace.sheets.map((s) => s.order)).toEqual([0, 1, 2]);
    expect(after.workspace.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it("目标为末位表时无副作用", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const sheets = useAppStore.getState().workspace.sheets;
    const last = sheets[sheets.length - 1];
    if (last === undefined) throw new Error("missing last");
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().closeSheetsToRight(last.sheetId);
    const after = useAppStore.getState();
    expect(after.workspace.sheets.map((s) => s.name)).toEqual([
      "HOLDING REGISTERS Sheet 1",
      "HOLDING REGISTERS Sheet 2",
    ]);
    expect(after.workspace.updatedAt).toBe(before);
  });

  it("目标为首位表时右侧全部关闭且目标激活", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const first = firstSheetId();
    useAppStore.getState().closeSheetsToRight(first);
    const after = useAppStore.getState();
    expect(after.workspace.sheets.map((s) => s.open)).toEqual([true, false]);
    expect(after.activeSheetId).toBe(first);
  });

  it("无效 sheetId 无副作用", () => {
    const before = useAppStore.getState().workspace.updatedAt;
    useAppStore.getState().closeSheetsToRight("missing" as SheetId);
    expect(useAppStore.getState().workspace.updatedAt).toBe(before);
  });

  it("不影响被关闭表的数据（仍保留在工作区）", () => {
    const store = useAppStore.getState();
    clearAllSheetRows();
    const target = firstSheetId();
    store.addRow(target);
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (row === undefined) throw new Error("missing row");
    store.addSheet(); // Sheet 2（将被关闭，自带默认行）
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second");
    // 清空新表默认行后添加一行，便于验证数据保留。
    useAppStore.setState((state) => ({
      workspace: {
        ...state.workspace,
        sheets: state.workspace.sheets.map((sheet) =>
          sheet.sheetId === second ? { ...sheet, rows: [] } : sheet,
        ),
      },
    }));
    store.addRow(second);
    useAppStore.getState().closeSheetsToRight(target);
    const after = useAppStore.getState();
    const kept = after.workspace.sheets[0];
    if (kept === undefined) throw new Error("missing kept sheet");
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0]?.rowId).toBe(row.rowId);
    expect(after.workspace.sheets[1]?.open).toBe(false);
    expect(after.workspace.sheets[1]?.rows).toHaveLength(1);
  });
});

describe("setSheetRegisterRadix", () => {
  it("只修改目标表的 registerRadix，不影响其他表", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const first = firstSheetId();
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second sheet");
    expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe(
      "dec",
    );
    useAppStore.getState().setSheetRegisterRadix(first, "hex");
    const after = useAppStore.getState().workspace.sheets;
    expect(after[0]?.registerRadix).toBe("hex");
    expect(after[1]?.registerRadix).toBe("dec");
    expect(after.find((s) => s.sheetId === second)?.registerRadix).toBe("dec");
  });
});

describe("setSheetWriteVerify（2026-08-26）", () => {
  it("默认 OFF（不回读）；setSheetWriteVerify 只改目标表", () => {
    const first = firstSheetId();
    expect(useAppStore.getState().workspace.sheets[0]?.writeVerify).toEqual({
      mode: "off",
      delayMs: null,
    });
    useAppStore.getState().addSheet(); // Sheet 2
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second sheet");

    useAppStore.getState().setSheetWriteVerify(first, {
      mode: "delayed",
      delayMs: 200,
    });
    const after = useAppStore.getState().workspace.sheets;
    expect(after.find((s) => s.sheetId === first)?.writeVerify).toEqual({
      mode: "delayed",
      delayMs: 200,
    });
    expect(after.find((s) => s.sheetId === second)?.writeVerify).toEqual({
      mode: "off",
      delayMs: null,
    });
  });

  it("setSheetWriteVerify 到 OFF 持久化到工作区", () => {
    const first = firstSheetId();
    useAppStore.getState().setSheetWriteVerify(first, {
      mode: "off",
      delayMs: null,
    });
    expect(useAppStore.getState().workspace.sheets[0]?.writeVerify).toEqual({
      mode: "off",
      delayMs: null,
    });
  });
});

describe("setSheetAddressTransform / setThemePrimary", () => {
  it("默认 null；setSheetAddressTransform 只改目标表并持久化", () => {
    const first = firstSheetId();
    expect(
      useAppStore.getState().workspace.sheets[0]?.addressTransform,
    ).toBeNull();
    useAppStore.getState().addSheet(); // Sheet 2
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (second === undefined) throw new Error("missing second sheet");

    useAppStore.getState().setSheetAddressTransform(first, {
      transformId: "fixture.offset",
      enabled: true,
    });
    const after = useAppStore.getState().workspace.sheets;
    expect(after.find((s) => s.sheetId === first)?.addressTransform).toEqual({
      transformId: "fixture.offset",
      enabled: true,
    });
    expect(
      after.find((s) => s.sheetId === second)?.addressTransform,
    ).toBeNull();
  });

  it("setSheetAddressTransform(null) 关闭表级调整", () => {
    const first = firstSheetId();
    useAppStore.getState().setSheetAddressTransform(first, {
      transformId: "fixture.offset",
      enabled: true,
    });
    useAppStore.getState().setSheetAddressTransform(first, null);
    expect(
      useAppStore.getState().workspace.sheets[0]?.addressTransform,
    ).toBeNull();
  });

  it("setThemePrimary 持久化到 workspace.preferences.themePrimary（预设 ID）；null 重置", () => {
    useAppStore.getState().setThemePrimary("fixture-theme:indigo");
    expect(useAppStore.getState().themePrimary).toBe("fixture-theme:indigo");
    expect(useAppStore.getState().workspace.preferences.themePrimary).toBe(
      "fixture-theme:indigo",
    );
    useAppStore.getState().setThemePrimary(null);
    expect(useAppStore.getState().themePrimary).toBeNull();
    expect(
      useAppStore.getState().workspace.preferences.themePrimary,
    ).toBeNull();
  });

  it("setThemeColorSeed / setPluginsReady：首帧主色过渡状态（2026-09-16），不入工作区持久化", () => {
    // 初始：无缓存种子、插件未就绪（首帧一律按注册表 + 默认蓝）。
    expect(useAppStore.getState().themeColorSeed).toBeNull();
    expect(useAppStore.getState().pluginsReady).toBe(false);

    const before = useAppStore.getState().workspace;
    useAppStore.getState().setThemeColorSeed("#4f46e5");
    useAppStore.getState().setPluginsReady(true);
    expect(useAppStore.getState().themeColorSeed).toBe("#4f46e5");
    expect(useAppStore.getState().pluginsReady).toBe(true);
    // 纯运行时状态：不触碰工作区（缓存由组合根的启动缓存订阅另行写回）。
    expect(useAppStore.getState().workspace).toBe(before);

    useAppStore.getState().setThemeColorSeed(null);
    useAppStore.getState().setPluginsReady(false);
    expect(useAppStore.getState().themeColorSeed).toBeNull();
    expect(useAppStore.getState().pluginsReady).toBe(false);
  });
});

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
    expect(tree).toMatchObject({ ok: true, value: [{ children: [
      { __virtualChild: { address: 0xfffe } }, { __virtualChild: { address: 0x10000 } },
    ] }] });
    expect(store.commitRowAddress(first.rowId, "100000000").ok).toBe(false);
    expect(rowInSheet(sheet.sheetId)).toMatchObject({ addressDraft: "100000000", addressValue: null });
  });

  function rowInSheet(sheetId: SheetId) {
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === sheetId);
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
    if (!result.ok)
      expect(result.error.code).toBe("ADDRESS_INVALID_CHARACTERS");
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
    if (decRow === undefined || hexRow === undefined)
      throw new Error("missing row");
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
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === id);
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
    const row = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === sheetId)?.rows[0];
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
    const row = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === sheetId)?.rows[0];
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
  function addRowWithText(
    dataType: DataType,
    cellText: string,
    registerCount = 1,
  ): RegisterRow {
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
    expect(after.workspace.sheets[0]?.columnOrder).toEqual([
      "data",
      "name",
      "no",
    ]);
    expect(after.workspace.sheets[1]?.columnOrder).toEqual([
      "data",
      "name",
      "no",
    ]);
  });
});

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
    expect(
      useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.order),
    ).toEqual([1, 2, 3]);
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
    expect(
      useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.order),
    ).toEqual([1, 2, 3]);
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
    expect(after.workspace.sheets[0]?.rows.map((r) => r.order)).toEqual([
      1, 2, 3,
    ]);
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
    const pluginBeforeRows =
      useAppStore.getState().workspace.sheets[1]?.rows.length ?? 0;
    await store.pasteRows(pluginSheetId, null);
    const after = useAppStore.getState();
    // 新表自带默认行：粘贴被拒后行数不变。
    expect(after.workspace.sheets[1]?.rows).toHaveLength(pluginBeforeRows);
    expect(after.messages.at(-1)?.messageKey).toBe(
      "messages.clipboardTypeMismatch",
    );
    // 同类型表（核心→核心）不受影响：粘贴 1 行 → 默认行 +1。
    store.addSheet();
    const core2 = useAppStore.getState().workspace.sheets[2]?.sheetId;
    if (core2 === undefined) throw new Error("missing core2 sheet");
    const core2BeforeRows =
      useAppStore.getState().workspace.sheets[2]?.rows.length ?? 0;
    await store.pasteRows(core2, null);
    expect(useAppStore.getState().workspace.sheets[2]?.rows).toHaveLength(
      core2BeforeRows + 1,
    );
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
    if (sheet1 === undefined || sheet2 === undefined)
      throw new Error("missing sheets");
    const row1 = sheet1.rows[0];
    const row2 = sheet1.rows[1];
    if (row1 === undefined || row2 === undefined)
      throw new Error("missing rows");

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
    expect(after.workspace.updatedAt).toBeGreaterThanOrEqual(
      before.workspace.updatedAt,
    );
    expect(after.workspace.sheets[0]?.updatedAt).toBeGreaterThanOrEqual(
      sheet1.updatedAt,
    );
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
    if (sheet === undefined || row === undefined)
      throw new Error("missing row");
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
    expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.name).toBe(
      "updated",
    );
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
    const profile =
      stored !== undefined && stored.protocol === "rtu" ? stored : undefined;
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
      stored !== undefined && stored.protocol === "rtu"
        ? stored.requestTimeoutMs
        : undefined,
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
    expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(
      address,
    );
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
      messageKey: "errors.requestTimeout",
      detail: "REQUEST_TIMEOUT",
    });
    expect(state.rowSuccess["r1" as RowId]).toBeUndefined();
  });

  it("recordManualResult：写入成功(no-verify)写成功点(kind=write)", () => {
    const store = useAppStore.getState();
    store.recordManualResult(
      "r1" as RowId,
      ok({ kind: "write-succeeded-no-verify" }),
      "write",
      { writeOutcome: { kind: "write-succeeded-no-verify" } },
    );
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
    expect(useAppStore.getState().pollingOutcomes["r1" as RowId]).toBe(
      "failure",
    );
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
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === id);
    const row = sheet?.rows[0];
    if (row === undefined) throw new Error("missing row");
    // createEmptyRow 默认 dataType=hex；校验断言用 unsigned 的 DATA_INVALID_NUMBER。
    useAppStore
      .getState()
      .updateRow(row.rowId, (r) => ({ ...r, dataType: "unsigned" }));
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
    expect(
      useAppStore.getState().cellValidationErrors[`${row.rowId}:data`],
    ).toBeUndefined();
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
    expect(
      useAppStore.getState().cellValidationErrors[`${row.rowId}:data`],
    ).toEqual({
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
    const added = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === sheetId)?.rows[0];
    if (added === undefined) throw new Error("missing row");
    useAppStore.getState().commitRowAddress(added.rowId, "1000-1001");
    // 模拟已读取：registerValues=[0x1234, 0xABCD]、cellText="1234 ABCD"。
    useAppStore.getState().updateRow(added.rowId, (r) => ({
      ...r,
      dataType: "hex" as DataType,
      cellText: "1234 ABCD",
      registerValues: [{ value: 0x1234 }, { value: 0xabcd }],
    }));

    const result = useAppStore
      .getState()
      .commitCellText(added.rowId, "FFFF 0000");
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
    expect(parent.children?.map((c) => c.__virtualChild.dataText)).toEqual([
      "FFFF",
      "0000",
    ]);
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
      expect(useAppStore.getState().workspace.sheets[0]?.rows.length).toBe(
        beforeCount + 1,
      );
      store.undo();
      expect(useAppStore.getState().workspace.sheets[0]?.rows.length).toBe(
        beforeCount,
      );
      store.redo();
      expect(useAppStore.getState().workspace.sheets[0]?.rows.length).toBe(
        beforeCount + 1,
      );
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
      expect(
        useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.rowId)[0],
      ).toBe(second.rowId);
      store.undo();
      expect(
        useAppStore.getState().workspace.sheets[0]?.rows.map((r) => r.rowId),
      ).toEqual(before);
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
      expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe(
        "hex",
      );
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
      expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe(
        "dec",
      );
      store.redo();
      expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe(
        "hex",
      );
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
    expect(
      useAppStore.getState().cellValidationErrors[`${row.rowId}:data`],
    ).toBeUndefined();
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
    expect(
      useAppStore.getState().cellValidationErrors[`${row.rowId}:data`],
    ).toBeTruthy();
  });
});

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
    expect(useAppStore.getState().workspaceImportDraft?.preview.name).toBe(
      "Imported",
    );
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
    useAppStore.getState().updateRow(row.rowId, (current) => ({ ...current, dataType: "float64", registerCount: 2 }));
    expect(useAppStore.getState().bindTrace(row.rowId)).toBeNull();
    useAppStore.getState().updateRow(row.rowId, (current) => ({ ...current, registerCount: 4 }));
    expect(useAppStore.getState().bindTrace(row.rowId)?.quantity).toBe(4);
  });
  function addFirstRowForTrace() {
    clearAllSheetRows();
    const id = firstSheetId();
    useAppStore.getState().addRow(id);
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((s) => s.sheetId === id);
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
    expect(
      useAppStore.getState().traceWindows[row.rowId]?.buffer.snapshot(),
    ).toEqual([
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
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.length).toBe(
      1,
    );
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
    useAppStore
      .getState()
      .appendTraceSample(row.rowId, { ...old, ...restarted });
    expect(
      useAppStore.getState().traceWindows[row.rowId]?.buffer.snapshot()[0]?.no,
    ).toBe(1);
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
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.length).toBe(
      0,
    );
    const rebound = useAppStore.getState().bindTrace(row.rowId);
    if (rebound === null) throw new Error("missing binding");
    useAppStore.getState().appendTraceSample(row.rowId, { ...old, ...rebound });
    useAppStore.getState().setConnectionState("disconnected");
    useAppStore.getState().appendTraceSample(row.rowId, { ...old, ...rebound });
    expect(useAppStore.getState().traceWindows[row.rowId]?.buffer.length).toBe(
      1,
    );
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
    useAppStore
      .getState()
      .setThemeConfig({ token: { colorBgContainer: "#1e1e1e" } });
    const after = useAppStore.getState();
    expect(after.themeConfig?.token?.colorBgContainer).toBe("#1e1e1e");
    expect(after.workspace).toBe(before);
  });

  it("setThemeConfig(null) 清除宿主主题（回退两态）", () => {
    useAppStore
      .getState()
      .setThemeConfig({ token: { colorBgContainer: "#1e1e1e" } });
    useAppStore.getState().setThemeConfig(null);
    expect(useAppStore.getState().themeConfig).toBeNull();
  });
});
