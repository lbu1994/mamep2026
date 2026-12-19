import { openRegisterType } from "../../../test/register-type-menu";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyWorkspace, type DataType } from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { initI18n } from "../../../i18n";
import { MOBILE_LAYOUT_MEDIA_QUERY } from "../../../shared/layout/breakpoints";
import { setMatchMediaMatches } from "../../../test/match-media";
import { RegisterTable } from "./RegisterTable";

function currentRow() {
  const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
  if (row === undefined) throw new Error("Missing fixture row");
  return row;
}

function setup(count: number, dataType: DataType = "hex") {
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  if (sheet === undefined) throw new Error("Missing fixture sheet");
  sheet.rows = sheet.rows.slice(0, 1);
  useAppStore.setState({ ...useAppStore.getInitialState(), workspace });
  const store = useAppStore.getState();
  store.commitRowAddress(currentRow().rowId, `100-${99 + count}`);
  store.setRowDataType(currentRow().rowId, dataType);
  return sheet.sheetId;
}

beforeEach(() => initI18n());

describe.each([false, true])(
  "floating-point Type option (mobile: %s)",
  (mobile) => {
    beforeEach(() => setMatchMediaMatches(MOBILE_LAYOUT_MEDIA_QUERY, mobile));

    it.each([1, 2, 3, 4, 5])(
      "enables the single option only for supported widths: %i",
      async (count) => {
        render(<RegisterTable sheetId={setup(count)} />);
        const control = await screen.findByRole("combobox", { name: "Type" });
        const enabled = count === 2 || count === 4;
        fireEvent.click(control);
        const option = await screen.findByRole("menuitemcheckbox", { name: "Floating point" });
        expect(screen.queryByText("Float32")).toBeNull();
        expect(screen.queryByText("Float64")).toBeNull();
        expect(option.getAttribute("aria-disabled") === "true").toBe(!enabled);
        fireEvent.click(option);
        await waitFor(() =>
          expect(currentRow().dataType).toBe(
            enabled ? (count === 2 ? "float32" : "float64") : "hex",
          ),
        );
        if (enabled) {
          expect(
            screen.queryByRole("combobox", { name: "Scale" }),
          ).toBeNull();
        }
      },
    );

    it.each(["float32", "float64"] as const)(
      "shows the unified label for saved %s rows",
      async (type) => {
        render(
          <RegisterTable sheetId={setup(type === "float32" ? 2 : 4, type)} />,
        );
        const control = await screen.findByRole("combobox", { name: "Type" });
        expect(control.textContent).toContain("Floating point");
        expect(currentRow().dataType).toBe(type);
      },
    );

    it.each(["float32", "float64"] as const)(
      "shows one Chinese floating-point option for %s",
      async (type) => {
        initI18n("zh-CN");
        render(
          <RegisterTable sheetId={setup(type === "float32" ? 2 : 4, type)} />,
        );
        const control = await screen.findByRole("combobox", { name: "类型" });
        expect(control.textContent).toContain("浮点数");
        fireEvent.click(control);
        expect(await screen.findAllByRole("menuitemcheckbox", { name: "浮点数" })).toHaveLength(1);
        expect(screen.queryByText(/32.*浮点|64.*浮点/)).toBeNull();
        expect(currentRow().dataType).toBe(type);
      },
    );

    it.each([
      [2, "3FC0 0000", [0x3fc0, 0], "float32"],
      [4, "3FF8 0000 0000 0000", [0x3ff8, 0, 0, 0], "float64"],
    ] as const)(
      "decodes the selected float precision from %i raw registers",
      async (count, text, words, type) => {
        const sheetId = setup(count);
        expect(
          useAppStore.getState().commitCellText(currentRow().rowId, text).ok,
        ).toBe(true);
        render(<RegisterTable sheetId={sheetId} />);
        const control = await screen.findByRole("combobox", { name: "Type" });
        fireEvent.click(control);
        fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Floating point" }));
        await waitFor(() =>
          expect(currentRow()).toMatchObject({
            dataType: type,
            cellText: "1.5",
          }),
        );
        expect(currentRow().registerValues?.map((word) => word.value)).toEqual(
          words,
        );
        expect(
          document.querySelector('[data-register-cell="data"]')?.textContent,
        ).toContain("1.5");
      },
    );

    it.each([2, 4])(
      "excludes floating point from single-register children of a %i-register row",
      async (count) => {
        render(
          <RegisterTable
            sheetId={setup(count, count === 2 ? "float32" : "float64")}
          />,
        );
        fireEvent.click(
          await screen.findByRole("button", { name: "Expand row" }),
        );
        const controls = await screen.findAllByRole("combobox", {
          name: "Type",
        });
        expect(controls).toHaveLength(count + 1);
        for (const control of controls.slice(1)) {
          const cell = control.closest<HTMLElement>('[data-column-key="type"]');
          if (!cell) throw new Error("Missing child cell");
          expect(control.textContent).toContain("HEX");
          const menu = await openRegisterType(cell);
          expect(menu.getByRole("menuitemcheckbox", { name: "HEX" })).toBeTruthy();
          expect(menu.queryByRole("menuitemcheckbox", { name: "Floating point" })).toBeNull();
          fireEvent.keyDown(within(cell).getByRole("combobox"), { key: "Escape", keyCode: 27, which: 27 });
        }
      },
    );
  },
);

it("changes float precision with the range and restores both in one undo step", () => {
  setup(2, "float32");
  const store = useAppStore.getState();
  const rowId = currentRow().rowId;
  store.commitCellText(rowId, "1.5");
  expect(currentRow().registerValues?.map((word) => word.value)).toEqual([
    0x3fc0, 0,
  ]);
  const historyLength = useAppStore.getState().undoStack.length;
  const result = store.commitRowAddress(rowId, "100-103");
  expect(result.ok && result.value.dataType).toBe("float64");
  expect(currentRow()).toMatchObject({
    dataType: "float64",
    registerCount: 4,
    cellText: "1.5",
    registerValues: null,
  });
  expect(useAppStore.getState().undoStack).toHaveLength(historyLength + 1);
  store.undo();
  expect(currentRow()).toMatchObject({
    dataType: "float32",
    registerCount: 2,
    // Address undo restores edit fields, not previous device words.
    cellText: "1.5",
    registerValues: null,
  });
  store.redo();
  expect(currentRow()).toMatchObject({ dataType: "float64", registerCount: 4 });
  store.commitRowAddress(rowId, "100-101");
  expect(currentRow()).toMatchObject({ dataType: "float32", registerCount: 2 });
  store.undo();
  expect(currentRow()).toMatchObject({ dataType: "float64", registerCount: 4 });
  store.redo();
  expect(currentRow()).toMatchObject({ dataType: "float32", registerCount: 2 });
});

it("keeps float precision and raw values when an address edit is rejected", () => {
  setup(4, "float64");
  const store = useAppStore.getState();
  const rowId = currentRow().rowId;
  store.commitCellText(rowId, "1.5");
  const historyLength = useAppStore.getState().undoStack.length;
  expect(store.commitRowAddress(rowId, "100-99").ok).toBe(false);
  expect(currentRow()).toMatchObject({
    dataType: "float64",
    registerCount: 4,
    addressDraft: "100-99",
    cellText: "1.5",
  });
  expect(currentRow().registerValues?.map((word) => word.value)).toEqual([
    0x3ff8, 0, 0, 0,
  ]);
  expect(useAppStore.getState().undoStack).toHaveLength(historyLength);
});

it("flags unsupported ranges and clears the error when a supported width is restored", async () => {
  render(<RegisterTable sheetId={setup(4, "float64")} />);
  const store = useAppStore.getState();
  const rowId = currentRow().rowId;
  act(() => {
    store.commitRowAddress(rowId, "100-102");
  });
  expect(currentRow()).toMatchObject({ dataType: "float64", registerCount: 3 });
  expect(
    useAppStore.getState().cellValidationErrors[`${rowId}:type`],
  ).toBeDefined();
  act(() => {
    store.commitRowAddress(rowId, "100-101");
  });
  expect(currentRow()).toMatchObject({ dataType: "float32", registerCount: 2 });
  expect(
    useAppStore.getState().cellValidationErrors[`${rowId}:type`],
  ).toBeUndefined();
  await waitFor(() =>
    expect(document.querySelector(".ant-select-status-error")).toBeNull(),
  );
});
