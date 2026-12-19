/**
 * RegisterTable 三态状态点渲染测试（jsdom）。
 * 失败态渲染路径与成功态同构（同一 RowStatusDot），此处重点验证：
 * - 失败态：红点 + Tooltip/aria-label 承载原因（messageKey 渲染）
 * - 编辑完成态：灰点 + aria-label「已编辑，未同步到设备」
 * - 编辑态隐藏：进入编辑后状态点不显示（由 EditableCellValue trailing 控制）
 * 逻辑正确性（成功/失败/幂等/清除）由 row-result.test.ts 与 app-store.test.ts 覆盖。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntApp } from "antd";
import type { BatchReadHandle, BatchReadSummary } from "@mamep2026/communication";
import { createEmptyWorkspace, ok, RegisterAddress, type Result } from "@mamep2026/domain";
import { initI18n } from "../../../i18n";
import { useAppStore } from "../../../state/app-store";
import type { AppHost } from "../../../host/host";
import { RegisterTable } from "./RegisterTable";
import {
  sheetId,
  firstRowId,
  openRegisterMenu,
  buildRowSuccess,
  installResizeObserver,
} from "./RegisterTable.test-utils";

installResizeObserver();

it("shows an error without changing rows when tree expansion exceeds the limit", () => {
  initI18n();
  const before = useAppStore.getState();
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  const row = sheet?.rows[0];
  if (sheet === undefined || row === undefined) throw new Error("missing fixture row");
  row.registerCount = 1e12;
  useAppStore.setState({ workspace, host: null });
  const view = render(<RegisterTable sheetId={sheet.sheetId} />);
  try {
    expect(screen.getByRole("alert").textContent).toBe(
      "The workspace file is invalid or corrupted.",
    );
    expect(useAppStore.getState().workspace).toBe(workspace);
    expect(row.registerCount).toBe(1e12);
  } finally {
    view.unmount();
    useAppStore.setState(before);
  }
});

describe("RegisterTable 三态状态点", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: useAppStore.getState().workspace,
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
    });
  });

  it("失败态：Data 列渲染红点，aria-label 承载 i18n 原因", () => {
    useAppStore.setState({
      rowResults: {
        [firstRowId()]: {
          messageKey: "errors.requestTimeout",
          detail: "REQUEST_TIMEOUT",
        },
      },
    });
    render(<RegisterTable sheetId={sheetId()} />);
    expect(document.querySelector(".register-table__status-dot--error")).toBeTruthy();
    expect(screen.getByLabelText("No response from the device within the timeout.")).toBeTruthy();
  });

  it("编辑完成态：Data 列渲染灰点与 aria-label", () => {
    useAppStore.setState({ rowDirty: { [firstRowId()]: true } });
    render(<RegisterTable sheetId={sheetId()} />);
    expect(document.querySelector(".register-table__status-dot--dirty")).toBeTruthy();
    expect(screen.getByLabelText("Edited, not synced to device")).toBeTruthy();
  });

  it("成功态：Data 列渲染绿点与「Read successful」", () => {
    useAppStore.setState({
      rowSuccess: buildRowSuccess("read"),
    });
    render(<RegisterTable sheetId={sheetId()} />);
    expect(document.querySelector(".register-table__status-dot--success")).toBeTruthy();
    expect(screen.getByLabelText("Read successful")).toBeTruthy();
  });

  it("优先级：失败态 > 编辑完成态 > 成功态（同时存在只渲染一个点）", () => {
    useAppStore.setState({
      rowResults: {
        [firstRowId()]: {
          messageKey: "errors.requestTimeout",
          detail: null,
        },
      },
      rowDirty: { [firstRowId()]: true },
      rowSuccess: buildRowSuccess("read"),
    });
    render(<RegisterTable sheetId={sheetId()} />);
    const dots = document.querySelectorAll(".register-table__status-dot");
    expect(dots).toHaveLength(1);
    expect(document.querySelector(".register-table__status-dot--error")).toBeTruthy();
  });

  it("失败后编辑 Data：失败态清除并显示编辑完成态（回归：红点不压过灰点）", async () => {
    useAppStore.setState({
      rowResults: {
        [firstRowId()]: {
          messageKey: "errors.requestTimeout",
          detail: null,
        },
      },
    });
    render(<RegisterTable sheetId={sheetId()} />);
    // 初始：失败态红点。
    expect(document.querySelector(".register-table__status-dot--error")).toBeTruthy();
    // 编辑第一行 Data（点击 wrap 进入编辑态 → 第一行元素变为 Input）。
    const cell = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'),
    )[0];
    if (cell === undefined) throw new Error("missing data cell");
    fireEvent.click(cell);
    const input = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'),
    )[0];
    if (input === undefined) throw new Error("missing data input");
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      // 编辑提交后：失败态清除、编辑完成态显示（红点 → 灰点）。
      expect(document.querySelector(".register-table__status-dot--error")).toBeNull();
      expect(document.querySelector(".register-table__status-dot--dirty")).toBeTruthy();
    });
  });

  it("编辑态隐藏：进入 Data 编辑后状态点不显示（trailing 仅非编辑态渲染）", async () => {
    useAppStore.setState({
      rowResults: {
        [firstRowId()]: {
          messageKey: "errors.requestTimeout",
          detail: null,
        },
      },
    });
    render(<RegisterTable sheetId={sheetId()} />);
    // 每行一个 Data 单元格（aria-label 相同），取第一行。
    const cell = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'),
    )[0];
    if (cell === undefined) throw new Error("missing data cell");
    fireEvent.click(cell);
    await waitFor(() => {
      // 编辑态：Input 出现，状态点消失（trailing 仅非编辑态渲染）。
      expect(document.querySelector(".register-table__status-dot--error")).toBeNull();
      expect(document.querySelector('input[data-register-cell="data"]')).toBeTruthy();
    });
  });
});

describe("RegisterTable 单元格校验（回归：Data 列编辑校验恢复）", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      // 重置 workspace：避免前一个测试改过的 cellText/addressDraft 残留导致
      // 编辑草稿与显示值相同而短路（draft === value 不触发提交）。
      workspace: createEmptyWorkspace(),
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  /** 编辑第 index 行 Data 列提交指定值。 */
  async function commitDataCell(index: number, value: string): Promise<void> {
    const cell = Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'))[
      index
    ];
    if (cell === undefined) throw new Error("missing data cell");
    fireEvent.click(cell);
    const input = Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'))[
      index
    ];
    if (input === undefined) throw new Error("missing data input");
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter" });
  }

  it.each([
    ["float32", 2, "0.1", "0.10000000149011612", "Enter"],
    ["float32", 2, "0.1", "0.10000000149011612", "blur"],
    ["float64", 4, "9007199254740993", "9007199254740992", "Enter"],
    ["float64", 4, "9007199254740993", "9007199254740992", "blur"],
  ] as const)(
    "silently commits %s rounding on %s %s %s %s",
    async (type, count, inputText, expectedText, trigger) => {
      const rowId = firstRowId();
      useAppStore
        .getState()
        .updateRow(rowId, (row) => ({ ...row, dataType: type, registerCount: count }));
      render(<RegisterTable sheetId={sheetId()} />);
      const cell = document.querySelector<HTMLElement>('[data-register-cell="data"]');
      if (cell === null) throw new Error("missing data cell");
      fireEvent.click(cell);
      const input = document.querySelector<HTMLInputElement>('input[data-register-cell="data"]');
      if (input === null) throw new Error("missing data input");
      fireEvent.change(input, { target: { value: inputText } });
      if (trigger === "Enter") fireEvent.keyDown(input, { key: "Enter" });
      else fireEvent.blur(input);
      await waitFor(() => {
        expect(useAppStore.getState().workspace.sheets[0]?.rows[0]?.cellText).toBe(expectedText);
        expect(document.querySelector('[data-register-cell="data"]')?.textContent).toContain(
          expectedText,
        );
      });
      expect(useAppStore.getState().cellValidationErrors[`${rowId}:data`]).toBeUndefined();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.querySelector(".ant-message-notice")).toBeNull();
    },
  );

  it("Data 列提交非法值：非编辑态出现 error 样式（红框+Tooltip），输入被保留", async () => {
    render(<RegisterTable sheetId={sheetId()} />);
    // 默认 dataType=hex；"zz" 非法（DATA_HEX_INVALID）。
    await commitDataCell(0, "zz");
    await waitFor(() => {
      expect(
        document.querySelector(".register-table__editable-cell-value-wrap--error"),
      ).toBeTruthy();
    });
    // 输入被保留（§23 校验失败不清空用户输入）。
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="data"]'))[0]
        ?.textContent,
    ).toBe("zz");
    // 非法值不产生编辑完成态（灰点）。
    expect(document.querySelector(".register-table__status-dot--dirty")).toBeNull();
  });

  it("Data 列提交非法值后再次合法提交：error 样式消失", async () => {
    render(<RegisterTable sheetId={sheetId()} />);
    await commitDataCell(0, "zz");
    await waitFor(() => {
      expect(
        document.querySelector(".register-table__editable-cell-value-wrap--error"),
      ).toBeTruthy();
    });
    await commitDataCell(0, "1F");
    await waitFor(() => {
      expect(document.querySelector(".register-table__editable-cell-value-wrap--error")).toBeNull();
    });
  });

  it("地址列已有合法地址后提交非法值：同样出现 error 样式（回归：addressValue 非空时校验红字丢失）", async () => {
    // 先给第一行提交合法地址（默认表 radix=dec，"100" 合法）。
    useAppStore.getState().commitRowAddress(firstRowId(), "100");
    render(<RegisterTable sheetId={sheetId()} />);
    const cell = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="address"]'),
    )[0];
    if (cell === undefined) throw new Error("missing register cell");
    fireEvent.click(cell);
    const input = Array.from(
      document.querySelectorAll<HTMLElement>('[data-register-cell="address"]'),
    )[0];
    if (input === undefined) throw new Error("missing register input");
    fireEvent.change(input, { target: { value: "xyz" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(
        document.querySelector(".register-table__editable-cell-value-wrap--error"),
      ).toBeTruthy();
    });
    // 非法输入被保留。
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-register-cell="address"]'))[0]
        ?.textContent,
    ).toBe("xyz");
  });
});

describe("RegisterTable 斑马纹（rowClassName 按行号奇偶交替）", () => {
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

  it("奇数行带 register-table__row--striped、偶数行不带", () => {
    render(<RegisterTable sheetId={sheetId()} />);
    // 只取真实数据行（排除 ant-table-measure-row / ant-table-placeholder）。
    // 注意：隔离渲染没有上层 Tabs 的 .register-table-tabs 祖先类，选择器不加该前缀。
    const rows = Array.from(document.querySelectorAll(".ant-table-tbody > tr.ant-table-row"));
    expect(rows.length).toBeGreaterThanOrEqual(4);
    rows.forEach((row, index) => {
      expect(row.classList.contains("register-table__row--striped")).toBe(index % 2 === 1);
    });
  });
});

describe("RegisterTable 行级可访问名称", () => {
  beforeEach(() => {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) {
      const firstAddress = RegisterAddress.create(0);
      const secondAddress = RegisterAddress.create(1000);
      sheet.rows = sheet.rows.slice(0, 3).map((row, index) => ({
        ...row,
        addressDraft: index === 0 ? "0" : index === 1 ? "1000" : row.addressDraft,
        addressValue:
          index === 0
            ? firstAddress.ok
              ? firstAddress.value
              : null
            : index === 1
              ? secondAddress.ok
                ? secondAddress.value
                : null
              : null,
        registerCount: 1,
        registers: null,
      }));
    }
    useAppStore.setState({
      host: null,
      workspace,
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      pollingOutcomes: {},
      cellValidationErrors: {},
    });
  });

  it("WP/Read/Write 名称携带行号和地址，空地址退回行号", () => {
    render(<RegisterTable sheetId={sheetId()} />);

    expect(screen.getByRole("switch", { name: "Poll row 1, address 0" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Read row 1, address 0" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Write row 1, address 0" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "TM" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Poll row 2, address 1000" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Poll row 3" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Read row 3" })).toBeTruthy();
  });

  it("地址和行序变化后名称同步重算", async () => {
    render(<RegisterTable sheetId={sheetId()} />);

    useAppStore.getState().commitRowAddress(firstRowId(), "2000");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Read row 1, address 2000" })).toBeTruthy();
    });

    useAppStore.getState().moveRow(sheetId(), firstRowId(), "down");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Read row 2, address 2000" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Read row 1, address 1000" })).toBeTruthy();
    });
  });
});

describe("RegisterTable 全表读取取消", () => {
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

  it("运行态出现取消按钮，点击调用 handle.cancel 并立即退出运行态；promise 落定后汇总照常追加", async () => {
    let cancelCalls = 0;
    const deferred: {
      resolve: ((r: Result<BatchReadSummary>) => void) | null;
    } = { resolve: null };
    const fakeHost = {
      readAllRows: vi.fn(
        (): BatchReadHandle =>
          ({
            promise: new Promise<Result<BatchReadSummary>>((resolve) => {
              // 包装一层：Promise resolve 接受 Result | PromiseLike，收窄为目标函数类型。
              deferred.resolve = (r) => resolve(r);
            }),
            cancel: vi.fn(() => {
              cancelCalls += 1;
            }),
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
    // 小工作区（jsdom 渲染 50 行过慢易超时）：仅保留首表前 3 行。
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) sheet.rows = sheet.rows.slice(0, 3);
    useAppStore.setState({ host: fakeHost, workspace });

    // promise 落定走成功路径会调用 message.open：须包 <AntApp>。
    render(
      <AntApp>
        <RegisterTable sheetId={sheetId()} />
      </AntApp>,
    );
    // antd 图标计入可访问名（如 "reload Read All"），用正则匹配。
    await openRegisterMenu("Comm");
    fireEvent.click(screen.getByRole("menuitem", { name: /Read All/ }));

    // 运行态：取消按钮出现。
    await openRegisterMenu("Comm");
    const cancelButton = screen.getByRole("menuitem", { name: /Cancel/ });
    expect(cancelButton).toBeTruthy();

    // 点击取消：handle.cancel 被调用、取消按钮立即消失（不等 promise resolve）。
    fireEvent.click(cancelButton);
    expect(cancelCalls).toBe(1);
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: /Cancel/ })).toBeNull();
    });

    // 取消后 promise 落定：汇总消息（含 cancelled）照常追加，不抛错、不改运行态。
    deferred.resolve?.(
      ok({
        batchId: "b-1",
        totalRows: 1,
        eligibleRows: 1,
        successCount: 0,
        failureCount: 0,
        skippedCount: 0,
        cancelledCount: 1,
        startedAt: 0,
        completedAt: 1,
        durationMs: 1,
      }),
    );
    await waitFor(() => {
      const messages = useAppStore.getState().messages;
      expect(messages.at(-1)?.messageKey).toBe("table.batchSummary");
    });
  });
});
