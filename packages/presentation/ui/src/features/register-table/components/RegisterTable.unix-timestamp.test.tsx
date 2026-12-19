import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, ok } from "@mamep2026/domain";
import { applyReadValuesToRow } from "@mamep2026/register-table";
import { useAppStore } from "../../../state/app-store";
import { initI18n } from "../../../i18n";
import { RegisterTable } from "./RegisterTable";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

function current() {
  const sheet = useAppStore.getState().workspace.sheets[0];
  const row = sheet?.rows[0];
  if (!sheet || !row) throw new Error("Missing fixture row");
  return { sheet, row };
}

function setup(count: number, text = "") {
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  if (!sheet) throw new Error("Missing fixture sheet");
  sheet.rows = sheet.rows.slice(0, 1);
  useAppStore.setState({
    workspace,
    host: null,
    connectionState: "disconnected",
    rowResults: {},
    rowDirty: {},
    rowSuccess: {},
    cellValidationErrors: {},
    rowReadCompletions: {},
    selectedRowIds: [],
    undoStack: [],
    redoStack: [],
  });
  const store = useAppStore.getState();
  store.commitRowAddress(current().row.rowId, `100-${99 + count}`);
  store.setRowDataType(current().row.rowId, "unix-timestamp");
  if (text !== "") store.commitCellText(current().row.rowId, text);
  render(<RegisterTable sheetId={sheet.sheetId} />);
}

async function openEditor() {
  const cell = document.querySelector<HTMLElement>(
    '[data-register-cell="data"]',
  );
  if (!cell) throw new Error("Missing Data cell");
  fireEvent.click(cell);
  await act(() => vi.dynamicImportSettled());
  return await waitFor(() => {
    const input = document.querySelector<HTMLInputElement>(
      'input[data-register-cell="data"]',
    );
    if (!input) throw new Error("Missing timestamp input");
    return input;
  });
}

describe("Unix timestamp table editing", () => {
  beforeEach(() => initI18n());

  it.each([2, 4])(
    "uses the UTC date editor for %i registers",
    async (count) => {
      setup(count);
      const input = await openEditor();
      expect(document.querySelector(".ant-picker")).not.toBeNull();
      expect(screen.getByText("UTC")).toBeTruthy();
      fireEvent.input(input, {
        target: {
          value:
            count === 2 ? "2023-11-14 22:13:20" : "2023-11-14 22:13:20.123",
        },
      });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() =>
        expect(current().row.cellText).toBe(
          count === 2
            ? "2023-11-14 22:13:20 UTC"
            : "2023-11-14 22:13:20.123 UTC",
        ),
      );
      expect(current().row.registerValues?.map((word) => word.value)).toEqual(
        count === 2 ? [0x6553, 0xf100] : [0, 0x18b, 0xcfe5, 0x687b],
      );
    },
  );

  it("retains invalid input and flags precision loss after narrowing", async () => {
    setup(4, "2023-11-14 22:13:20.123 UTC");
    act(() => {
      useAppStore.getState().commitRowAddress(current().row.rowId, "100-101");
    });
    expect(current().row.cellText).toBe("2023-11-14 22:13:20.123 UTC");
    expect(
      useAppStore.getState().cellValidationErrors[
        `${current().row.rowId}:data`
      ],
    ).toBeDefined();
    const input = await openEditor();
    fireEvent.input(input, { target: { value: "2023-02-29 12:00:00" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(current().row.cellText).toBe("2023-02-29 12:00:00"),
    );
    expect(
      useAppStore.getState().cellValidationErrors[
        `${current().row.rowId}:data`
      ],
    ).toBeDefined();
  });

  it("edits out-of-calendar integers exactly and returns to a calendar display", async () => {
    setup(4, "18446744073709551615");
    const input = await openEditor();
    expect(document.querySelector(".ant-picker")).toBeNull();
    fireEvent.change(input, { target: { value: "9007199254740993" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(current().row.cellText).toBe("9007199254740993"),
    );
    const next = await openEditor();
    fireEvent.change(next, { target: { value: "1" } });
    fireEvent.blur(next);
    await waitFor(() =>
      expect(current().row.cellText).toBe("1970-01-01 00:00:00.001 UTC"),
    );
  });

  it("replaces a focused draft with a completed read", async () => {
    setup(4, "0");
    const input = await openEditor();
    fireEvent.input(input, { target: { value: "2025-01-01 00:00:00.000" } });
    act(() => {
      const { row } = current();
      const applied = applyReadValuesToRow(row, [0, 0x18b, 0xcfe5, 0x687b]);
      if (!applied.ok) throw new Error(applied.error.code);
      useAppStore
        .getState()
        .recordPollResult(row.rowId, ok([0, 0x18b, 0xcfe5, 0x687b]));
      useAppStore.getState().updateRow(row.rowId, () => applied.value);
    });
    await waitFor(() => expect(input.value).toBe("2023-11-14 22:13:20.123"));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(current().row.cellText).toBe("2023-11-14 22:13:20.123 UTC"),
    );
  });
  it("restores timestamp type and words through undo and redo", () => {
    setup(4, "9007199254740993");
    const before = current().row;
    act(() => useAppStore.getState().setRowDataType(before.rowId, "hex"));
    expect(current().row.cellText).toBe("0020 0000 0000 0001");
    act(() => useAppStore.getState().undo());
    expect(current().row.dataType).toBe("unix-timestamp");
    expect(current().row.cellText).toBe("9007199254740993");
    expect(current().row.registerValues).toEqual(before.registerValues);
    act(() => useAppStore.getState().redo());
    expect(current().row.dataType).toBe("hex");
    expect(current().row.cellText).toBe("0020 0000 0000 0001");
  });
});
