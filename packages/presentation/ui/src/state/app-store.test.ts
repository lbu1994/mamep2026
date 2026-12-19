import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyWorkspace, defaultConfig, type SheetId } from "@mamep2026/domain";
import { useAppStore } from "./app-store";
import { initI18n } from "../i18n";
import {
  sheetNames,
  firstSheetId,
  clearAllSheetRows,
  resetWorkspace,
} from "./app-store.test-utils";

beforeEach(resetWorkspace);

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

    expect(useAppStore.getState().workspace.activeSheetId).toBe(openSheet.sheetId);
  });

  it("activeSheetId 指向不存在的表 → 回退首个打开的表", () => {
    const base = createEmptyWorkspace();
    useAppStore.getState().setWorkspace({
      ...base,
      activeSheetId: "sheet-missing" as SheetId,
    });

    expect(useAppStore.getState().workspace.activeSheetId).toBe(base.sheets[0]!.sheetId);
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
    expect(useAppStore.getState().workspace.sheets.map((s) => s.order)).toEqual([0, 1, 2]);
  });

  it("越界目标收敛到合法位置", () => {
    const store = useAppStore.getState();
    store.addSheet(); // Sheet 2
    const sheets = useAppStore.getState().workspace.sheets;
    const last = sheets[sheets.length - 1];
    if (last === undefined) throw new Error("missing sheet");
    useAppStore.getState().moveSheetTo(last.sheetId, 99);
    expect(sheetNames()).toEqual(["HOLDING REGISTERS Sheet 1", "HOLDING REGISTERS Sheet 2"]);
    useAppStore.getState().moveSheetTo(last.sheetId, -3);
    expect(sheetNames()).toEqual(["HOLDING REGISTERS Sheet 2", "HOLDING REGISTERS Sheet 1"]);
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
    expect(after.workspace.activeSheetId).toBe(after.workspace.sheets[1]?.sheetId);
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
    expect(sheet.rows).toHaveLength(defaultConfig.registerTable.defaultRowCount);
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
    expect(after.workspace.activeSheetId).toBe(after.workspace.sheets[1]?.sheetId);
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
    expect(after.workspace.sheets.map((s) => s.name)).toEqual(["HOLDING REGISTERS Sheet 2"]);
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
    expect(after.workspace.sheets.map((s) => s.open)).toEqual([false, true, false]);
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
    expect(after.workspace.sheets.map((s) => s.open)).toEqual([true, true, false]);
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
    expect(useAppStore.getState().workspace.sheets[0]?.registerRadix).toBe("dec");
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
    expect(useAppStore.getState().workspace.sheets[0]?.addressTransform).toBeNull();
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
    expect(after.find((s) => s.sheetId === second)?.addressTransform).toBeNull();
  });

  it("setSheetAddressTransform(null) 关闭表级调整", () => {
    const first = firstSheetId();
    useAppStore.getState().setSheetAddressTransform(first, {
      transformId: "fixture.offset",
      enabled: true,
    });
    useAppStore.getState().setSheetAddressTransform(first, null);
    expect(useAppStore.getState().workspace.sheets[0]?.addressTransform).toBeNull();
  });

  it("setThemePrimary 持久化到 workspace.preferences.themePrimary（预设 ID）；null 重置", () => {
    useAppStore.getState().setThemePrimary("fixture-theme:indigo");
    expect(useAppStore.getState().themePrimary).toBe("fixture-theme:indigo");
    expect(useAppStore.getState().workspace.preferences.themePrimary).toBe("fixture-theme:indigo");
    useAppStore.getState().setThemePrimary(null);
    expect(useAppStore.getState().themePrimary).toBeNull();
    expect(useAppStore.getState().workspace.preferences.themePrimary).toBeNull();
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
