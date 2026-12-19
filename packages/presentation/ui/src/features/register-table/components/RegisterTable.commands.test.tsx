import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntApp } from "antd";
import type { BatchReadHandle, BatchReadSummary, WriteOutcome } from "@mamep2026/communication";
import {
  createEmptyWorkspace,
  ok,
  RegisterAddress,
  type Result,
  type RowId,
} from "@mamep2026/domain";
import { initI18n } from "../../../i18n";
import { useAppStore } from "../../../state/app-store";
import type { AppHost } from "../../../host/host";
import { RegisterTable } from "./RegisterTable";
import {
  sheetId,
  firstRowId,
  openRegisterMenu,
  installResizeObserver,
} from "./RegisterTable.test-utils";

installResizeObserver();

describe("RegisterTable Read All 全局 message（2026-08-28）", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: createEmptyWorkspace(),
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  function fakeHostWithSummary(summary: BatchReadSummary): AppHost {
    return {
      readAllRows: vi.fn(
        (): BatchReadHandle =>
          ({
            promise: Promise.resolve(ok(summary)),
            cancel: vi.fn(),
          }) as BatchReadHandle,
      ),
      // 工具栏「从站地址 / Unit ID」label 需读活动协议。
      getCommProperties: vi.fn(() => ({
        protocol: "rtu" as const,
        portLabel: null,
        unitId: null,
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "off",
        timeoutMs: 1000,
        retryCount: 1,
        connectionState: "connected",
      })),
    } as unknown as AppHost;
  }

  function baseSummary(): BatchReadSummary {
    return {
      batchId: "b-1",
      totalRows: 8,
      eligibleRows: 8,
      successCount: 8,
      failureCount: 0,
      skippedCount: 0,
      cancelledCount: 0,
      startedAt: 0,
      completedAt: 152,
      durationMs: 152,
    };
  }

  it("skips invalid float widths in Read All and retains valid float64 quantities", async () => {
    const host = fakeHostWithSummary(baseSummary());
    const state = useAppStore.getState();
    const address = RegisterAddress.create(100);
    if (!address.ok) throw new Error("invalid test address");
    state.updateRow(firstRowId(), (row) => ({
      ...row,
      addressValue: address.value,
      dataType: "float32",
      registerCount: 1,
    }));
    const second = state.workspace.sheets[0]?.rows[1];
    if (second === undefined) throw new Error("missing second row");
    state.updateRow(second.rowId, (row) => ({
      ...row,
      addressValue: address.value,
      dataType: "float64",
      registerCount: 4,
    }));
    useAppStore.setState({ host });
    render(
      <AntApp>
        <RegisterTable sheetId={sheetId()} />
      </AntApp>,
    );
    await openRegisterMenu("Comm");
    fireEvent.click(screen.getByRole("menuitem", { name: /Read All/ }));
    await waitFor(() => expect(host.readAllRows).toHaveBeenCalled());
    expect(host.readAllRows).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ key: firstRowId(), address: null }),
        expect.objectContaining({ key: second.rowId, address: 100, quantity: 4 }),
      ]),
      expect.anything(),
    );
  });

  it("Read All 成功后弹出富内容全局 message（统计 + 耗时），底部消息照常追加", async () => {
    useAppStore.setState({ host: fakeHostWithSummary(baseSummary()) });
    render(
      <AntApp>
        <RegisterTable sheetId={sheetId()} />
      </AntApp>,
    );
    await openRegisterMenu("Comm");
    fireEvent.click(screen.getByRole("menuitem", { name: /Read All/ }));
    // 全局 message 渲染到 body（AntApp holder），内容为富内容组件。
    await waitFor(() => {
      expect(document.querySelector(".read-all-result")).toBeTruthy();
    });
    const root = document.querySelector(".read-all-result");
    expect(root?.textContent).toContain("Read All Complete");
    expect(root?.textContent).toContain("8 Succeeded");
    expect(root?.textContent).toContain("152 ms");
    // 底部面板消息照常追加（既有行为不回归）。
    await waitFor(() => {
      const messages = useAppStore.getState().messages;
      expect(messages.at(-1)?.messageKey).toBe("table.batchSummary");
    });
  });

  it("有失败时全局 message 标题为警示图标，失败 Tag 带 error 语义色", async () => {
    useAppStore.setState({
      host: fakeHostWithSummary({
        ...baseSummary(),
        successCount: 6,
        failureCount: 2,
      }),
    });
    render(
      <AntApp>
        <RegisterTable sheetId={sheetId()} />
      </AntApp>,
    );
    await openRegisterMenu("Comm");
    fireEvent.click(screen.getByRole("menuitem", { name: /Read All/ }));
    await waitFor(() => {
      expect(document.querySelector(".read-all-result")).toBeTruthy();
    });
    // （antd 图标 class 用 icon.name：ExclamationCircleFilled → anticon-exclamation-circle）
    expect(document.querySelector(".anticon-exclamation-circle")).toBeTruthy();
    expect(document.querySelector(".read-all-result .ant-tag-error")).toBeTruthy();
  });
});

describe("RegisterTable 键盘快捷键（PRD §8.3 P1，2026-08-30）", () => {
  beforeEach(() => {
    initI18n();
    // 小工作区（jsdom 渲染 50 行过慢易超时）：仅保留首表前 3 行。
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) sheet.rows = sheet.rows.slice(0, 3);
    useAppStore.setState({
      host: null,
      workspace,
      // 重置活动表：避免本文件其他用例把 activeSheetId 设成非空值后污染活动表守卫
      // （handleGlobalKeyDown 只响应活动表）。
      activeSheetId: null,
      connectionState: "connected",
      selectedRowIds: [],
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
      connectionModalOpen: false,
      settingsModalOpen: false,
      helpModalOpen: false,
      workspaceImportDraft: null,
      pendingDeleteSheetId: null,
      pendingBulkClose: null,
    });
  });

  function makeHost(overrides: Partial<AppHost> = {}): AppHost {
    return {
      readAllRows: vi.fn(
        (): BatchReadHandle =>
          ({
            promise: new Promise<Result<BatchReadSummary>>(() => {}),
            cancel: vi.fn(),
          }) as BatchReadHandle,
      ),
      readRow: vi.fn(async (): Promise<Result<number | number[]>> => ok(42)),
      writeRow: vi.fn(async (): Promise<Result<WriteOutcome>> =>
        ok({ kind: "write-succeeded-no-verify" } as WriteOutcome),
      ),
      getCommProperties: vi.fn(() => ({
        protocol: "rtu" as const,
        portLabel: null,
        unitId: null,
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "off",
        timeoutMs: 1000,
        retryCount: 1,
        connectionState: "connected",
      })),
      ...overrides,
    } as unknown as AppHost;
  }

  function rowIdAt(index: number): RowId {
    const row = useAppStore.getState().workspace.sheets[0]?.rows[index];
    if (row === undefined) throw new Error(`missing row ${index}`);
    return row.rowId;
  }

  function fireKeyOn(
    target: Element | Document | Window,
    key: string,
    mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {},
  ): void {
    fireEvent.keyDown(target, {
      key,
      ctrlKey: mods.ctrl ?? false,
      metaKey: false,
      shiftKey: mods.shift ?? false,
      altKey: mods.alt ?? false,
    });
  }

  it("F9 触发全表读取（Read All），运行中再按 F9 取消", async () => {
    const cancel = vi.fn();
    const readAllRows = vi.fn(
      (): BatchReadHandle =>
        ({
          promise: new Promise<Result<BatchReadSummary>>(() => {}),
          cancel,
        }) as BatchReadHandle,
    );
    useAppStore.setState({ host: makeHost({ readAllRows }) });
    render(
      <AntApp>
        <RegisterTable sheetId={sheetId()} />
      </AntApp>,
    );

    fireKeyOn(window, "F9");
    expect(readAllRows).toHaveBeenCalledTimes(1);
    expect(readAllRows).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ unitAddress: 1, protocol: "rtu" }),
    );
    fireKeyOn(window, "F9");
    expect(cancel).toHaveBeenCalledTimes(1);
    await openRegisterMenu("Comm");
    expect(screen.getByRole("menuitem", { name: /Read All/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Cancel/ })).toBeNull();
  });

  it("F8 读取选中行（readRow 被调用，Data 值更新为回读值）", async () => {
    const readRow = vi.fn(async (): Promise<Result<number | number[]>> => ok(42));
    useAppStore.setState({
      host: makeHost({ readRow }),
      selectedRowIds: [rowIdAt(0)],
    });
    render(<RegisterTable sheetId={sheetId()} />);

    fireKeyOn(window, "F8");
    await waitFor(() => {
      expect(readRow).toHaveBeenCalledTimes(1);
    });
    expect(readRow).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ unitAddress: 1, protocol: "rtu" }),
    );
    await waitFor(() => {
      const row = useAppStore
        .getState()
        .workspace.sheets[0]?.rows.find((r) => r.rowId === rowIdAt(0));
      // 默认行 dataType 为 HEX：42 → "002A"。
      expect(row?.cellText).toBe("002A");
    });
  });

  it("Ctrl+Shift+Enter 写入选中行（writeRow 被调用）", async () => {
    const writeRow = vi.fn(async (): Promise<Result<WriteOutcome>> =>
      ok({ kind: "write-succeeded-no-verify" } as WriteOutcome),
    );
    useAppStore.setState({
      host: makeHost({ writeRow }),
      selectedRowIds: [rowIdAt(0)],
    });
    render(<RegisterTable sheetId={sheetId()} />);

    fireKeyOn(window, "Enter", { ctrl: true, shift: true });
    await waitFor(() => {
      expect(writeRow).toHaveBeenCalledTimes(1);
    });
    expect(writeRow).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({ unitAddress: 1, protocol: "rtu" }),
    );
  });

  it("Alt+P 切换选中行的轮询（WP）开关", () => {
    useAppStore.setState({ host: makeHost(), selectedRowIds: [rowIdAt(0)] });
    render(<RegisterTable sheetId={sheetId()} />);
    const before = useAppStore
      .getState()
      .workspace.sheets[0]?.rows.find((r) => r.rowId === rowIdAt(0))?.pollingEnabled;

    fireKeyOn(window, "p", { alt: true });
    const after = useAppStore
      .getState()
      .workspace.sheets[0]?.rows.find((r) => r.rowId === rowIdAt(0))?.pollingEnabled;
    expect(after).toBe(!before);
  });

  it("↑/↓ 移动选中行（焦点在表格体内，替换单选）", () => {
    useAppStore.setState({
      host: makeHost(),
      selectedRowIds: [rowIdAt(1)],
    });
    render(<RegisterTable sheetId={sheetId()} />);
    const table = document.querySelector(".ant-table");
    expect(table).toBeTruthy();

    fireKeyOn(table!, "ArrowDown");
    expect(useAppStore.getState().selectedRowIds).toEqual([rowIdAt(2)]);
    fireKeyOn(table!, "ArrowUp");
    expect(useAppStore.getState().selectedRowIds).toEqual([rowIdAt(1)]);
  });

  it("额外的 tm 列宽不改变当前列的数量和宽度", () => {
    useAppStore.setState({ host: makeHost() });
    const widths = () =>
      Array.from(document.querySelectorAll("colgroup col"), (col) => col.getAttribute("style"));
    const original = render(<RegisterTable sheetId={sheetId()} />);
    const expected = widths();
    expect(expected.length).toBeGreaterThan(0);
    original.unmount();
    useAppStore.getState().setSheetColumnWidths(sheetId(), { tm: 999 });
    render(<RegisterTable sheetId={sheetId()} />);
    expect(widths()).toEqual(expected);
  });

  it("Ctrl+Alt+R 按内容调整列宽并保留列序", () => {
    const st = useAppStore.getState();
    st.setSheetColumnWidths(sheetId(), { no: 60 });
    st.setSheetColumnOrder(sheetId(), ["no", "tm"]);
    useAppStore.setState({ host: makeHost() });
    render(<RegisterTable sheetId={sheetId()} />);

    fireKeyOn(window, "r", { ctrl: true, alt: true });
    const sheet = useAppStore.getState().workspace.sheets.find((s) => s.sheetId === sheetId());
    expect(sheet?.columnWidths.comment).toBeGreaterThan(0);
    expect(sheet?.columnOrder).toEqual(["no", "tm"]);
  });

  it("弹窗打开时表格级快捷键被抑制（F8 不读取）", () => {
    const readRow = vi.fn(async (): Promise<Result<number | number[]>> => ok(42));
    useAppStore.setState({
      host: makeHost({ readRow }),
      selectedRowIds: [rowIdAt(0)],
      settingsModalOpen: true,
    });
    render(<RegisterTable sheetId={sheetId()} />);

    fireKeyOn(window, "F8");
    expect(readRow).not.toHaveBeenCalled();
  });
});

describe("RegisterTable 基础表", () => {
  function withSheetType(type: string): void {
    const workspace = useAppStore.getState().workspace;
    const sheets = workspace.sheets.map((sheet, index) =>
      index === 0 ? { ...sheet, type } : sheet,
    );
    useAppStore.setState({ workspace: { ...workspace, sheets } });
  }

  it.each(["discrete-input", "input-register"])("%s hides the Write column", (type) => {
    initI18n();
    withSheetType(type);
    useAppStore.setState({
      host: null,
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
    useAppStore.getState().setSheetColumnOrder(sheetId(), ["write", "read", "data"]);
    render(<RegisterTable sheetId={sheetId()} />);
    expect(screen.queryByRole("columnheader", { name: "Write" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Write row / })).toHaveLength(0);
    expect(screen.getByRole("columnheader", { name: "Read" })).toBeTruthy();
  });

  it("线圈表（可读写）：Write 按钮可用（connected + 合法地址）", () => {
    initI18n();
    withSheetType("coil");
    const workspace = useAppStore.getState().workspace;
    const firstSheet = workspace.sheets[0];
    const address = RegisterAddress.create(0);
    const rows = (firstSheet?.rows ?? []).map((row, index) =>
      index === 0
        ? {
            ...row,
            dataType: "bool" as const,
            addressDraft: "0",
            addressValue: address.ok ? address.value : null,
          }
        : row,
    );
    const sheets = workspace.sheets.map((sheet, index) =>
      index === 0 ? { ...sheet, rows } : sheet,
    );
    useAppStore.setState({
      workspace: { ...workspace, sheets },
      host: null,
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
    render(<RegisterTable sheetId={sheetId()} />);
    const writeButtons = screen.getAllByRole("button", {
      name: /^Write row /,
    });
    expect(writeButtons.length).toBeGreaterThan(0);
    // 首行有合法地址：按钮可用。
    expect((writeButtons[0] as HTMLButtonElement).disabled).toBe(false);
  });
});
