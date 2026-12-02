import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { useAppStore } from "../app-store";
import { initI18n } from "../i18n";
import { RegisterTable } from "./RegisterTable";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

function firstSheet() {
  const sheet = useAppStore.getState().workspace.sheets[0];
  if (sheet === undefined) throw new Error("Missing fixture sheet");
  return sheet;
}

describe("register cell hints", () => {
  beforeEach(() => {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("Missing fixture sheet");
    sheet.rows = sheet.rows.slice(0, 1);
    useAppStore.setState({
      workspace,
      host: null,
      connectionState: "disconnected",
      cellValidationErrors: {},
      rowResults: {},
      rowSuccess: {},
      rowDirty: {},
      traceWindows: {},
    });
  });

  it("opens Trace with Space, keeps it checked while open, and resets on close", async () => {
    const user = userEvent.setup();
    const row = firstSheet().rows[0];
    if (row === undefined) throw new Error("Missing fixture row");
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    const checkbox = screen.getByRole<HTMLInputElement>("checkbox", {
      name: /^Trace row 1/,
    });
    act(() => checkbox.focus());
    await user.keyboard(" ");
    expect(checkbox.checked).toBe(true);
    expect(useAppStore.getState().traceWindows[row.rowId]?.playing).toBe(false);
    await user.keyboard(" ");
    expect(checkbox.checked).toBe(true);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeDefined();
    act(() => useAppStore.getState().closeTraceWindow(row.rowId));
    expect(checkbox.checked).toBe(false);
    expect(document.activeElement).toBe(checkbox);
  });

  it("loads a disabled action's explanation on hover without replacing its button", async () => {
    const user = userEvent.setup();
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    const button = screen.getByRole("button", { name: /^Read row 1/ });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(
      document.querySelector(
        ".register-table__cell-hint .register-table__wp-hint-anchor",
      ),
    ).toBeNull();
    const reasonId = button.getAttribute("aria-describedby");
    expect(reasonId).not.toBeNull();
    expect(document.getElementById(reasonId ?? "")?.textContent).toContain(
      "Connect the device",
    );

    await user.hover(button);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Connect the device",
    );
    expect(screen.getByRole("button", { name: /^Read row 1/ })).toBe(button);
    await user.unhover(button);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(screen.getByRole("button", { name: /^Read row 1/ })).toBe(button);
  });

  it("keeps the type control and its focus when an error hint opens, closes or clears", async () => {
    const user = userEvent.setup();
    const row = firstSheet().rows[0];
    if (row === undefined) throw new Error("Missing fixture row");
    useAppStore.setState({
      cellValidationErrors: {
        [`${row.rowId}:type`]: { messageKey: "Test type error", detail: null },
      },
    });
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    const control = await screen.findByRole("combobox", { name: "Type" });
    act(() => control.focus());
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Test type error",
    );
    expect(document.activeElement).toBe(control);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(document.activeElement).toBe(control);

    await user.hover(control);
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Test type error",
    );
    act(() => useAppStore.getState().setRowDataType(row.rowId, "hex"));
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(screen.getByRole("combobox", { name: "Type" })).toBe(control);
    expect(document.activeElement).toBe(control);
  });

  it("表头与 Type 选项未截断时不输出原生 title，悬停不弹提示", async () => {
    const user = userEvent.setup();
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    const header = screen.getByRole("columnheader", { name: "Name" });
    expect(header.getAttribute("title")).toBeNull();
    await user.hover(header.querySelector("span") ?? header);
    expect(screen.queryByRole("tooltip")).toBeNull();

    await user.click(screen.getByRole("combobox", { name: "Type" }));
    const label = await screen.findByText("Binary", {
      selector: ".ant-select-item-option-content > span",
    });
    const option = label.closest(".ant-select-item-option");
    expect(option?.getAttribute("title") ?? "").toBe("");
    await user.hover(label);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
