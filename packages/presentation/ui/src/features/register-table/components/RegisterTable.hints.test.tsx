import { Capture } from "../../trace/studio/capture";
import { Picker } from "../../trace/studio/Dialogs";
import { createProfile, newWindow, closeWindow, MAX_TRACE_PROFILES } from "../../trace/studio/registry";
import { TraceSidebar } from "../../trace/studio/TraceSidebar";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RegisterAddress, createEmptyWorkspace } from "@mamep2026/domain";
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

it("opens Trace from the sidebar without starting or duplicating the profile", () => {
  initI18n();
  useAppStore.setState({ workspace: createEmptyWorkspace(), host: null });
  const sheet = firstSheet();
  const onOpen = vi.fn();
  const view = render(<TraceSidebar sheets={[sheet]} currentSheet={sheet} onOpen={onOpen} />);
  fireEvent.click(screen.getByTestId("new-trace"));
  expect(firstSheet().traceProfiles ?? []).toHaveLength(0);
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Current table/ }));
  const profile = firstSheet().traceProfiles?.[0];
  if (!profile) throw Error("Missing Trace profile");
  expect(new Capture(profile.id, sheet.sheetId, profile).active).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: /^Trace 1 · .* · Open$/ }));
  expect(firstSheet().traceProfiles?.[0]).toBe(profile);
  expect(firstSheet().traceProfiles).toHaveLength(1);
  act(() => closeWindow(profile.id));
  expect(firstSheet().traceProfiles?.[0]?.open).toBe(false);
  view.rerender(<TraceSidebar sheets={[sheet]} currentSheet={undefined} onOpen={onOpen} />);
  fireEvent.click(screen.getByTestId("new-trace"));
  expect(screen.queryByText("Current table")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(firstSheet().traceProfiles).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /^Trace 1 · .* · Closed$/ }));
  expect(firstSheet().traceProfiles).toEqual([profile]);
  expect(onOpen).toHaveBeenCalledTimes(3);
  view.rerender(<TraceSidebar sheets={[]} currentSheet={undefined} onOpen={onOpen} />);
  expect(screen.getByTestId("new-trace").hasAttribute("disabled")).toBe(true);
});

it("can choose a closed table when the current table has no free Trace slots", () => {
  initI18n();
  useAppStore.setState({ workspace: createEmptyWorkspace(), host: null });
  useAppStore.getState().addSheet("holding-register", "Source");
  const { workspace } = useAppStore.getState();
  const current = firstSheet();
  const other = workspace.sheets[1];
  const profile = createProfile(current.sheetId, "Trace");
  if (!other || !profile) throw Error("Missing Trace fixtures");
  other.open = false;
  other.name = current.name;
  current.traceProfiles = Array.from({ length: MAX_TRACE_PROFILES }, (_, index) => ({
    ...profile, id: "saved-" + index, number: index + 1, open: false,
  }));
  const onOpen = vi.fn();
  render(<TraceSidebar sheets={workspace.sheets} currentSheet={current} onOpen={onOpen} />);
  fireEvent.click(screen.getByTestId("new-trace"));
  const picker = within(screen.getByRole("dialog", { name: "New Trace" }));
  const full = picker.getByRole("button", { name: /#1.*128 Trace configurations.*Current table/ });
  expect(full.hasAttribute("disabled")).toBe(true);
  fireEvent.click(picker.getByRole("button", { name: /#2 .*Slave Address/ }));
  expect(onOpen).toHaveBeenCalledOnce();
  expect(firstSheet().traceProfiles).toHaveLength(MAX_TRACE_PROFILES);
  const updated = useAppStore.getState().workspace.sheets[1];
  expect(updated?.traceProfiles).toHaveLength(1);
  expect(updated?.open).toBe(false);
});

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

  function createCapture() {
    const sheetId = firstSheet().sheetId;
    for (const [index, row] of firstSheet().rows.entries()) {
      const address = RegisterAddress.create(index);
      if (!address.ok) throw Error("Invalid address");
      row.addressValue = address.value;
      row.addressDraft = String(index);
    }
    act(() => newWindow(sheetId));
    const profile = firstSheet().traceProfiles?.[0];
    if (!profile) throw Error("Missing Trace profile");
    return new Capture(profile.id, sheetId, profile);
  }
  it("keeps Trace out of the table toolbar and columns", () => {
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    expect(screen.queryByRole("columnheader", { name: "TM" })).toBeNull();
    expect(screen.queryByTestId("new-trace")).toBeNull();
  });
  it("disables multi-register strings in the picker and explains why", async () => {
    const row = firstSheet().rows[0];
    if (!row) throw Error("Missing row");
    useAppStore
      .getState()
      .updateRow(row.rowId, (current) => ({ ...current, dataType: "string", registerCount: 2 }));
    const capture = createCapture();
    render(<Picker capture={capture} close={vi.fn()} />);
    const box = await screen.findByRole("checkbox");
    expect(box.hasAttribute("disabled")).toBe(true);
    expect(box.closest("label")?.title).toContain("multi-register strings");
    fireEvent.click(box);
    expect(capture.channels).toEqual([]);
  });
  it.each([false, true])(
    "adds just the chosen row with prior multi-selection=%s",
    async (selected) => {
      const workspace = createEmptyWorkspace();
      const sheet = workspace.sheets[0],
        first = sheet?.rows[0],
        second = sheet?.rows[1];
      if (!sheet || !first || !second) throw Error("Missing rows");
      sheet.rows = [first, second];
      const selectedRowIds = selected ? [first.rowId, second.rowId] : [first.rowId];
      useAppStore.setState({ workspace, selectedRowIds });
      const capture = createCapture();
      const release = capture.mount();
      try {
        render(<Picker capture={capture} close={vi.fn()} />);
        const box = (await screen.findAllByRole("checkbox"))[1];
        if (!box) throw Error("Missing second choice");
        fireEvent.click(box);
        fireEvent.click(screen.getByRole("button", { name: "Add channels (1)" }));
        expect(capture.channels.map((c) => c.rowId)).toEqual([second.rowId]);
        expect(useAppStore.getState().selectedRowIds).toEqual(selectedRowIds);
      } finally {
        release();
      }
    },
  );

  it("loads a disabled action's explanation on hover without replacing its button", async () => {
    const user = userEvent.setup();
    render(<RegisterTable sheetId={firstSheet().sheetId} />);
    const button = screen.getByRole("button", { name: /^Read row 1/ });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(
      document.querySelector(".register-table__cell-hint .register-table__wp-hint-anchor"),
    ).toBeNull();
    const reasonId = button.getAttribute("aria-describedby");
    expect(reasonId).not.toBeNull();
    expect(document.getElementById(reasonId ?? "")?.textContent).toContain("Connect the device");

    await user.hover(button);
    expect((await screen.findByRole("tooltip")).textContent).toContain("Connect the device");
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

    const cell = screen
      .getByRole("combobox", { name: "Type" })
      .closest<HTMLElement>("[data-column-key]");
    if (!cell) throw new Error("Missing Type cell");
    const menu = await openRegisterType(cell);
    const option = menu.getByRole("menuitemcheckbox", { name: "Binary" });
    expect(option.getAttribute("title") ?? "").toBe("");
    await user.hover(option);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
