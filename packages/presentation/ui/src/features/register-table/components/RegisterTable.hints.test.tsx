import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { initI18n } from "../../../i18n";
import { openRegisterType } from "../../../test/register-type-menu";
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

  it("opens Trace from the row menu and preserves the existing model", async () => {
    const row = firstSheet().rows[0];
    if (row === undefined) throw new Error("Missing fixture row");
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    expect(screen.queryByRole("columnheader", { name: "TM" })).toBeNull();
    const handle = screen.getByRole("checkbox", { name: /drag to reorder/i });
    fireEvent.contextMenu(handle);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Open Trace" }),
    );
    const model = useAppStore.getState().traceWindows[row.rowId];
    expect(model?.playing).toBe(false);
    fireEvent.contextMenu(handle);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Open Trace" }),
    );
    expect(useAppStore.getState().traceWindows[row.rowId]).toBe(model);
    act(() => useAppStore.getState().closeTraceWindow(row.rowId));
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
  });

  it("disables new Trace for multi-register strings and explains why", async () => {
    const row = firstSheet().rows[0];
    if (row === undefined) throw new Error("Missing fixture row");
    useAppStore.getState().updateRow(row.rowId, (current) => ({
      ...current,
      dataType: "string",
      registerCount: 2,
    }));
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    fireEvent.contextMenu(
      screen.getByRole("checkbox", { name: /drag to reorder/i }),
    );
    const item = await screen.findByRole("menuitem", { name: "Open Trace" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    const user = userEvent.setup();
    await user.hover(screen.getByText("Open Trace"));
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "multi-register strings",
    );
    fireEvent.click(item);
    expect(useAppStore.getState().traceWindows[row.rowId]).toBeUndefined();
  });

  it.each([false, true])(
    "opens only the context row with previous multi-selection=%s",
    async (selected) => {
      const workspace = createEmptyWorkspace();
      const sheet = workspace.sheets[0];
      const first = sheet?.rows[0];
      const second = sheet?.rows[1];
      if (!sheet || !first || !second) throw new Error("Missing fixture rows");
      sheet.rows = [first, second];
      useAppStore.setState({
        workspace,
        selectedRowIds: selected ? [first.rowId, second.rowId] : [first.rowId],
      });
      render(<RegisterTable sheetId={sheet.sheetId} />);
      const handles = screen.getAllByRole("checkbox", {
        name: /drag to reorder/i,
      });
      const handle = handles[1];
      if (!handle) throw new Error("Missing second row handle");
      fireEvent.contextMenu(handle);
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "Open Trace" }),
      );
      expect(Object.keys(useAppStore.getState().traceWindows)).toEqual([
        second.rowId,
      ]);
      expect(useAppStore.getState().selectedRowIds).toEqual(
        selected ? [first.rowId, second.rowId] : [second.rowId],
      );
    },
  );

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
    // Type errors are derived from the saved row and the current resolver.
    useAppStore.getState().updateRow(row.rowId, (value) => ({
      ...value,
      dataType: "float32",
      registerCount: 1,
    }));
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    const control = await screen.findByRole("combobox", { name: "Type" });
    act(() => control.focus());
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Register count is not valid for this type.",
    );
    expect(document.activeElement).toBe(control);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(document.activeElement).toBe(control);

    await user.hover(control);
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Register count is not valid for this type.",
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

    const cell = screen.getByRole("combobox", { name: "Type" }).closest<HTMLElement>("[data-column-key]");
    if (!cell) throw new Error("Missing Type cell");
    const menu = await openRegisterType(cell);
    const option = menu.getByRole("menuitemcheckbox", { name: "Binary" });
    expect(option.getAttribute("title") ?? "").toBe("");
    await user.hover(option);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
