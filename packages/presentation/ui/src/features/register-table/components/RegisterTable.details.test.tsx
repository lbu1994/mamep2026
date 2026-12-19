import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { initI18n } from "../../../i18n";
import { useAppStore } from "../../../state/app-store";
import { RegisterTable } from "./RegisterTable";
import { sheetId, installResizeObserver } from "./RegisterTable.test-utils";

installResizeObserver();

describe("RegisterTable 范围行子行可编辑化（2026-08-27）", () => {
  beforeEach(() => {
    initI18n();
    // 构造范围行：首行 registerCount=2 + registers 元数据 + registerValues。
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("missing sheet");
    const rows = sheet.rows.map((row, index) =>
      index === 0
        ? {
            ...row,
            registerCount: 2,
            registerValues: [{ value: 0x12 }, { value: 0x34 }],
            cellText: "0012 0034",
            registers: [
              { name: "Hi", comment: "high", dataType: "hex" as const },
              { name: "Lo", comment: "low", dataType: "unsigned" as const },
            ],
          }
        : row,
    );
    useAppStore.setState({
      host: null,
      workspace: { ...workspace, sheets: [{ ...sheet, rows }] },
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  /** 展开首行（范围行）→ 子行渲染。 */
  function expandRangeRow(): void {
    const expandIcon = document.querySelector(".ant-table-row-expand-icon");
    if (expandIcon === null) throw new Error("missing expand icon");
    fireEvent.click(expandIcon);
    // 展开后 2 个子行出现（各列 aria-label 数量 +2）。
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="data"]')).length,
    ).toBeGreaterThanOrEqual(3);
  }

  it("子行 Name 可编辑并写回父行 registers[0].name", async () => {
    render(<RegisterTable sheetId={sheetId()} />);
    expandRangeRow();
    // Name 单元格：父行 1 + 子行 2；子行第一个是 index 1。
    const cells = Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="name"]'));
    expect(cells.length).toBeGreaterThanOrEqual(3);
    const childName = cells[1];
    if (childName === undefined) throw new Error("missing child name cell");
    expect(childName.textContent).toBe("Hi");
    fireEvent.click(childName);
    const input = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="name"]'),
    )[1];
    if (input === undefined) throw new Error("missing child name input");
    fireEvent.change(input, { target: { value: "H1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.registers?.[0]?.name).toBe("H1");
    });
  });

  it("子行 Data 可编辑并同步父行 registerValues 与组合文本", async () => {
    render(<RegisterTable sheetId={sheetId()} />);
    expandRangeRow();
    // 子行 0 显示自身 Type（hex）格式化的值 "0012"。
    const cells = Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'));
    expect(cells.length).toBeGreaterThanOrEqual(3);
    const childData = cells[1];
    if (childData === undefined) throw new Error("missing child data cell");
    fireEvent.click(childData);
    const input = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'),
    )[1];
    if (input === undefined) throw new Error("missing child data input");
    fireEvent.change(input, { target: { value: "AB" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
      expect(row?.registerValues?.map((v) => v.value)).toEqual([0xab, 0x34]);
      expect(row?.cellText).toBe("00AB 0034");
    });
  });

  it("子行 Comment 可编辑并写回父行 registers[1].comment", async () => {
    render(<RegisterTable sheetId={sheetId()} />);
    expandRangeRow();
    const cells = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="comment"]'),
    );
    expect(cells.length).toBeGreaterThanOrEqual(3);
    const childComment = cells[2];
    if (childComment === undefined) throw new Error("missing child comment");
    expect(childComment.textContent).toBe("low");
    fireEvent.click(childComment);
    const input = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="comment"]'),
    )[2];
    if (input === undefined) throw new Error("missing child comment input");
    fireEvent.change(input, { target: { value: "L2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.registers?.[1]?.comment).toBe(
        "L2",
      );
    });
  });
});

describe("RegisterTable 位明细展开", () => {
  function setupBinaryRow(
    options: {
      sheetType?: string;
      /** 覆盖父行原始值（传 null 模拟「未读取」）；省略时用 0x8001。 */
      registerValues?: { value: number }[] | null;
    } = {},
  ): void {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("missing sheet");
    const values = "registerValues" in options ? options.registerValues : [{ value: 0x8001 }];
    const rows = sheet.rows.map((row, index) =>
      index === 0
        ? {
            ...row,
            dataType: "binary" as const,
            registerValues: values,
            cellText: values === null ? "" : "10000000 00000001",
            bitComments: [Array.from({ length: 16 }, (_, bit) => (bit === 15 ? "alarm" : ""))],
            bitNames: [Array.from({ length: 16 }, (_, bit) => (bit === 15 ? "Alarm bit" : ""))],
          }
        : row,
    );
    useAppStore.setState({
      host: null,
      workspace: {
        ...workspace,
        sheets: [{ ...sheet, type: options.sheetType ?? sheet.type, rows }],
      },
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
      undoStack: [],
      redoStack: [],
    });
  }

  function expandBitRow(): void {
    const expandIcon = document.querySelector(".ant-table-row-expand-icon");
    if (expandIcon === null) throw new Error("missing expand icon");
    fireEvent.click(expandIcon);
  }

  function bitToggle(bit: number): HTMLElement {
    const toggle = document.querySelector<HTMLElement>(
      `[data-row-key$=":b${bit}"] [data-register-cell="data"]`,
    );
    if (toggle === null) throw new Error(`missing bit ${bit} toggle`);
    return toggle;
  }

  it("Address 列按「寄存器地址 + Bit 序号」渲染（bit15 → bit0），掩码作为 hover 提示", () => {
    setupBinaryRow();
    render(<RegisterTable sheetId={sheetId()} />);
    expandBitRow();
    // 默认表 radix=dec（defaultConfig.registerTable.addressRadix），空地址即 0。
    const bit15 = screen.getByText("0 Bit 15");
    expect(bit15.getAttribute("title")).toBe("0x8000");
    const bit0 = screen.getByText("0 Bit 0");
    expect(bit0.getAttribute("title")).toBe("0x0001");
  });

  it("位行 Name 可编辑并写回父行 bitNames（入撤销栈）", async () => {
    setupBinaryRow();
    render(<RegisterTable sheetId={sheetId()} />);
    expandBitRow();
    // Name 单元格顺序：父行 1 + 位行 16（bit15 在前）。
    const cells = Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="name"]'));
    const bitName = cells[1];
    if (bitName === undefined) throw new Error("missing bit name cell");
    fireEvent.click(bitName);
    const input = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="name"]'),
    )[1];
    if (input === undefined) throw new Error("missing bit name input");
    fireEvent.change(input, { target: { value: "Alarm" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.bitNames?.[0]?.[15]).toBe(
        "Alarm",
      );
      expect(useAppStore.getState().undoStack).toHaveLength(1);
    });
  });

  it("位行 Data 只提供开关（1/0），不提供输入框", () => {
    setupBinaryRow();
    render(<RegisterTable sheetId={sheetId()} />);
    expandBitRow();
    // 16 行位明细各一个开关；位行内不存在输入框（交互简化）。
    expect(document.querySelectorAll(".register-table__bit-value").length).toBe(16);
    expect(document.querySelectorAll(".register-table__bit-value input").length).toBe(0);
    expect(document.querySelectorAll('[data-register-cell="data"].ant-switch')).toHaveLength(16);
    const bit15 = bitToggle(15);
    expect(bit15.nextElementSibling?.textContent).toBe("1");
    expect(bitToggle(14).nextElementSibling?.textContent).toBe("0");
    // 开关状态与位值一致（0x8001：bit15 = 1、bit14 = 0）。
    expect(bit15.getAttribute("aria-checked")).toBe("true");
    expect(bitToggle(14).getAttribute("aria-checked")).toBe("false");
  });

  it("未读取时显示破折号且仍可切换（按全 0 基准）", () => {
    setupBinaryRow({ registerValues: null });
    render(<RegisterTable sheetId={sheetId()} />);
    expandBitRow();
    const bit0 = bitToggle(0);
    expect(bit0.getAttribute("aria-checked")).toBe("false");
    expect(bit0.nextElementSibling?.textContent).toBe("—");
    fireEvent.click(bit0);
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    expect(row?.registerValues?.map((v) => v.value)).toEqual([0x0001]);
    expect(row?.cellText).toBe("00000000 00000001");
    const after = bitToggle(0);
    expect(after.getAttribute("aria-checked")).toBe("true");
    expect(after.nextElementSibling?.textContent).toBe("1");
  });

  it("点击切换控件改位值并同步父行当前值（不入撤销栈、不进入编辑态）", () => {
    setupBinaryRow();
    render(<RegisterTable sheetId={sheetId()} />);
    expandBitRow();
    const toggle = bitToggle(0);
    fireEvent.click(toggle);
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    expect(row?.registerValues?.[0]?.value).toBe(0x8000);
    expect(row?.cellText).toBe("10000000 00000000");
    // 位值=当前值变更：不入撤销栈；位行 Data 不进入编辑态（只有开关、无输入框）。
    expect(useAppStore.getState().undoStack).toHaveLength(0);
    expect(document.querySelectorAll(".register-table__bit-value input").length).toBe(0);
  });

  it("位注释可编辑并写回父行 bitComments（入撤销栈）", async () => {
    setupBinaryRow();
    render(<RegisterTable sheetId={sheetId()} />);
    expandBitRow();
    // 位行按 bit15 → bit0 渲染；第 1 个 Comment 单元格是父行，第 2 个是 bit15。
    const cells = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="comment"]'),
    );
    const bitComment = cells[1];
    if (bitComment === undefined) throw new Error("missing bit comment cell");
    expect(bitComment.textContent).toBe("alarm");
    fireEvent.click(bitComment);
    const input = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="comment"]'),
    )[1];
    if (input === undefined) throw new Error("missing bit comment input");
    fireEvent.change(input, { target: { value: "warning" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.bitComments?.[0]?.[15]).toBe(
        "warning",
      );
      expect(useAppStore.getState().undoStack).toHaveLength(1);
    });
  });

  it("范围行寄存器子行展开后切换位值 → 同步父行组合文本（两层嵌套）", () => {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("missing sheet");
    const rows = sheet.rows.map((row, index) =>
      index === 0
        ? {
            ...row,
            registerCount: 2,
            dataType: "binary" as const,
            registerValues: [{ value: 0x8001 }, { value: 0x0002 }],
            cellText: "10000000 00000001 00000000 00000010",
          }
        : row,
    );
    useAppStore.setState({
      host: null,
      workspace: { ...workspace, sheets: [{ ...sheet, rows }] },
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
      undoStack: [],
      redoStack: [],
    });
    render(<RegisterTable sheetId={sheetId()} />);

    // 第一层：展开范围行 → 2 个寄存器子行。
    expandBitRow();
    const childExpandIcons = document.querySelectorAll(".ant-table-row-expand-icon");
    const childIcon = childExpandIcons[1];
    if (childIcon === undefined) throw new Error("missing child expand icon");
    fireEvent.click(childIcon);

    // 第二层：寄存器 0 的 bit15（当前为 1）切为 0。
    const toggle = bitToggle(15);
    fireEvent.click(toggle);
    const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
    expect(row?.registerValues?.map((v) => v.value)).toEqual([0x0001, 0x0002]);
    expect(row?.cellText).toBe("00000000 00000001 00000000 00000010");
  });

  it("只读表（input-register）可展开位明细但切换与 Name/注释编辑禁用", () => {
    setupBinaryRow({ sheetType: "input-register" });
    render(<RegisterTable sheetId={sheetId()} />);
    expandBitRow();
    expect(screen.getByText("0 Bit 15")).toBeDefined();
    const toggle = bitToggle(15);
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    // 只读表同样只有开关、无输入框。
    expect(document.querySelectorAll(".register-table__bit-value input").length).toBe(0);
    // 只读：Name/Comment 单元格不进入编辑（无 role=button）。
    const bitComment = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="comment"]'),
    )[1];
    expect(bitComment?.getAttribute("role")).toBeNull();
    const bitName = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="name"]'),
    )[1];
    expect(bitName?.getAttribute("role")).toBeNull();
  });
});
