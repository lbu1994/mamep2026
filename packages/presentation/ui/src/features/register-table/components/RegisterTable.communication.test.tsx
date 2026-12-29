import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App as AntApp } from "antd";
import type {
  BatchReadHandle,
  BatchReadSummary,
  ConnectionState,
  WriteOutcome,
} from "@mamep2026/communication";
import { createEmptyWorkspace, ok, RegisterAddress, type Result } from "@mamep2026/domain";
import { initI18n } from "../../../i18n";
import { useAppStore } from "../../../state/app-store";
import type { AppHost } from "../../../host/host";
import { RegisterTable } from "./RegisterTable";
import { sheetId, openRegisterMenu, installResizeObserver } from "./RegisterTable.test-utils";

installResizeObserver();

describe("RegisterTable 行操作视觉权重", () => {
  beforeEach(() => {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) sheet.rows = sheet.rows.slice(0, 3);
    useAppStore.setState({
      host: null,
      workspace,
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  it("行级 READ/WRITE 保留独立的文字按钮，通信用主题色标识", () => {
    render(<RegisterTable sheetId={sheetId()} />);

    const rowActions = [
      ...screen.getAllByRole("button", { name: /^Read row / }),
      ...screen.getAllByRole("button", { name: /^Write row / }),
    ];
    expect(rowActions.length).toBeGreaterThan(0);
    for (const action of rowActions) {
      expect(action.classList.contains("ant-btn-primary")).toBe(false);
      expect(action.classList.contains("register-table__row-action")).toBe(true);
      expect(action.textContent?.trim()).toMatch(/^(Read|Write)$/);
    }

    expect(
      screen.getByRole("button", { name: "Comm" }).classList.contains("table-menu-trigger--comm"),
    ).toBe(true);
  });

  it("手动读失败只提示重试当前行，断开时恢复禁用的读取按钮", () => {
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    const row = sheet?.rows[0];
    const address = RegisterAddress.create(0);
    if (!sheet || !row || !address.ok) throw new Error("Missing first row");
    sheet.rows = [{ ...row, addressDraft: "0", addressValue: address.value, cellText: "000F" }];
    useAppStore.setState({
      workspace,
      rowResults: {
        [row.rowId]: { messageKey: "errors.requestTimeout", detail: "REQUEST_TIMEOUT", manualRead: true },
      },
    });
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    const read = screen.getByRole("button", { name: "Read row 1, address 0 · Retry" });
    expect(read.textContent).toBe("Retry");
    expect(read.hasAttribute("data-retry")).toBe(true);
    expect(screen.getByRole("button", { name: /^Write row 1/ }).textContent).toBe("Write");
    expect(screen.getByText("000F")).toBeTruthy();
    view.unmount();
    useAppStore.setState({ connectionState: "disconnected" });
    render(<RegisterTable sheetId={sheet.sheetId} />);
    const disabled = screen.getByRole("button", { name: "Read row 1, address 0" });
    expect(disabled.textContent).toBe("Read");
    expect(disabled.hasAttribute("disabled")).toBe(true);
    expect(disabled.hasAttribute("data-retry")).toBe(false);
  });
});

describe("RegisterTable WP 轮询状态", () => {
  beforeEach(() => {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) {
      sheet.rows = sheet.rows.slice(0, 3);
      const first = sheet.rows[0];
      const address = RegisterAddress.create(0);
      if (first !== undefined && address.ok) {
        sheet.rows[0] = {
          ...first,
          addressDraft: "0",
          addressValue: address.value,
          pollingEnabled: true,
        };
      }
    }
    useAppStore.setState({
      host: null,
      workspace,
      connectionState: "connected",
      pollingOutcomes: {},
      rowResults: {},
    });
  });

  it("keeps polling switch keyboard actions and focus after toggling", async () => {
    const user = userEvent.setup();
    render(<RegisterTable sheetId={sheetId()} />);
    const control = screen.getByRole("switch", {
      name: "Poll row 1, address 0",
    });
    await user.hover(control);
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Poll row 1, address 0" })).toBe(control);
    await user.unhover(control);
    control.focus();
    await user.keyboard(" ");
    expect(control.getAttribute("aria-checked")).toBe("false");
    await user.keyboard("{Enter}");
    expect(control.getAttribute("aria-checked")).toBe("true");
    await user.keyboard("{ArrowLeft}");
    expect(control.getAttribute("aria-checked")).toBe("false");
    await user.keyboard("{ArrowRight}");
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(control);
  });

  it("关闭、等待、成功、失败使用不同视觉状态，并由辅助文本读出", async () => {
    const first = useAppStore.getState().workspace.sheets[0]?.rows[0];
    if (first === undefined) throw new Error("missing first row");
    const { container } = render(<RegisterTable sheetId={sheetId()} />);
    const wp = container.querySelector<HTMLElement>(".register-table__wp");
    if (wp === null) throw new Error("missing WP cell");

    expect(wp.dataset.pollingState).toBe("waiting");
    expect(wp.querySelector(".register-table__wp-indicator--waiting")).toBeTruthy();
    const wpSwitch = wp.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(wpSwitch).not.toBeNull();
    expect(
      document.getElementById(wpSwitch?.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe("Polling on, waiting for response · Last successful update: unknown");

    useAppStore.setState({
      pollingOutcomes: { [first.rowId]: "success" },
    });
    await waitFor(() => {
      expect(wp.dataset.pollingState).toBe("success");
    });
    expect(wp.querySelector(".register-table__wp-indicator--success")).toBeTruthy();

    useAppStore.setState({
      pollingOutcomes: { [first.rowId]: "failure" },
      rowResults: {
        [first.rowId]: {
          messageKey: "errors.requestTimeout",
          detail: null,
        },
      },
    });
    await waitFor(() => {
      expect(wp.dataset.pollingState).toBe("failure");
    });
    expect(wp.querySelector(".register-table__wp-indicator--failure")).toBeTruthy();
    expect(
      document.getElementById(wpSwitch?.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe(
      "Polling failed: No response from the device within the timeout. · Last successful update: unknown",
    );

    useAppStore.getState().setPollingEnabled(first.rowId, false);
    await waitFor(() => {
      expect(wp.dataset.pollingState).toBe("off");
    });
    expect(wp.querySelector(".register-table__wp-indicator")).toBeNull();
    expect(
      document.getElementById(wpSwitch?.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe("Polling off");
  }, 30_000);
});

describe("RegisterTable 离线通信操作门控", () => {
  const offlineStates: ConnectionState[] = ["disconnected", "failed", "interrupted"];

  it("三种离线态统一禁用通信入口、快捷键不发起请求，恢复连接后自动解锁", async () => {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) {
      sheet.rows = sheet.rows.slice(0, 1).map((row, index) => {
        const address = RegisterAddress.create(index);
        return {
          ...row,
          addressDraft: String(index),
          addressValue: address.ok ? address.value : null,
        };
      });
    }
    const readAllRows = vi.fn(
      (): BatchReadHandle =>
        ({
          promise: new Promise<Result<BatchReadSummary>>(() => {}),
          cancel: vi.fn(),
        }) as BatchReadHandle,
    );
    const readRow = vi.fn(async (): Promise<Result<number | number[]>> => ok(42));
    const writeRow = vi.fn(async (): Promise<Result<WriteOutcome>> =>
      ok({ kind: "write-succeeded-no-verify" } as WriteOutcome),
    );
    const host = {
      readAllRows,
      readRow,
      writeRow,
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
    const selectedRowId = workspace.sheets[0]?.rows[0]?.rowId;
    useAppStore.setState({
      host,
      workspace,
      activeSheetId: null,
      connectionState: "disconnected",
      connectionModalOpen: false,
      selectedRowIds: selectedRowId === undefined ? [] : [selectedRowId],
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
    render(
      <AntApp>
        <RegisterTable sheetId={sheetId()} />
      </AntApp>,
    );

    for (const state of offlineStates) {
      readAllRows.mockClear();
      readRow.mockClear();
      writeRow.mockClear();
      useAppStore.setState({ connectionState: state });
      await openRegisterMenu("Comm");
      expect(screen.getByRole("menuitem", { name: /Read All/ }).getAttribute("aria-disabled")).toBe(
        "true",
      );
      expect(screen.queryByRole("menuitem", { name: /Connect Device/ })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Comm" }));

      const communicationControls = [
        ...screen.getAllByRole("button", { name: /^Read row / }),
        ...screen.getAllByRole("button", { name: /^Write row / }),
        ...screen.getAllByRole("switch", { name: /^Poll row / }),
      ];
      expect(communicationControls.length).toBeGreaterThan(0);
      const descriptions = new Set<string>();
      for (const control of communicationControls) {
        expect((control as HTMLButtonElement).disabled).toBe(true);
        const describedBy = control.getAttribute("aria-describedby");
        expect(describedBy).toBeTruthy();
        const description = document.getElementById(describedBy ?? "");
        expect(description?.textContent).toBe(
          "Connect the device before reading, writing, or polling.",
        );
        descriptions.add(description?.textContent ?? "");
      }
      expect(descriptions.size).toBe(1);

      fireEvent.click(screen.getAllByRole("button", { name: /^Read row / })[0]!);
      fireEvent.click(screen.getAllByRole("button", { name: /^Write row / })[0]!);
      fireEvent.keyDown(window, { key: "F9" });
      fireEvent.keyDown(window, { key: "F8" });
      fireEvent.keyDown(window, {
        key: "Enter",
        ctrlKey: true,
        shiftKey: true,
      });
      fireEvent.keyDown(window, { key: "p", altKey: true });
      expect(readAllRows).not.toHaveBeenCalled();
      expect(readRow).not.toHaveBeenCalled();
      expect(writeRow).not.toHaveBeenCalled();
    }

    useAppStore.setState({ connectionState: "connected" });
    await openRegisterMenu("Comm");
    expect(
      screen.getByRole("menuitem", { name: /Read All/ }).getAttribute("aria-disabled"),
    ).not.toBe("true");
    expect(screen.queryByRole("menuitem", { name: /Connect Device/ })).toBeNull();
    for (const control of [
      ...screen.getAllByRole("button", { name: /^Read row / }),
      ...screen.getAllByRole("button", { name: /^Write row / }),
    ]) {
      expect((control as HTMLButtonElement).disabled).toBe(false);
      expect(control.getAttribute("aria-describedby")).toBeNull();
    }
    for (const control of screen.getAllByRole("switch", {
      name: /^Poll row /,
    })) {
      expect((control as HTMLButtonElement).disabled).toBe(false);
      expect(
        document.getElementById(control.getAttribute("aria-describedby") ?? "")?.textContent,
      ).toBe("Polling off");
    }
  }, 30_000);
});
