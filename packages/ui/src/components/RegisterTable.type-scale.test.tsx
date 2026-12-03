import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyRow,
  createEmptyWorkspace,
  type CoreSheetType,
  type DataType,
} from "@mamep2026/domain";
import { parseWorkspace, serializeWorkspace } from "@mamep2026/workspace";
import { useAppStore } from "../app-store";
import { initI18n } from "../i18n";
import { MOBILE_LAYOUT_MEDIA_QUERY } from "../layout/breakpoints";
import { setMatchMediaMatches } from "../test/match-media";
import { makeHost } from "../test/make-app-host";
import { RegisterTable } from "./RegisterTable";

function setup(
  dataType: DataType = "hex",
  sheetType: CoreSheetType = "holding-register",
) {
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  if (!sheet) throw new Error("Missing fixture sheet");
  sheet.type = sheetType;
  sheet.rows = [{ ...createEmptyRow(sheetType), dataType }];
  const { host } = makeHost();
  useAppStore.setState({ ...useAppStore.getInitialState(), workspace, host });
  return { sheet, host };
}

function currentRow() {
  const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
  if (!row) throw new Error("Missing fixture row");
  return row;
}

async function choose(control: HTMLElement, value: string, label: string) {
  if (control instanceof HTMLSelectElement) {
    fireEvent.change(control, { target: { value } });
    return;
  }
  fireEvent.mouseDown(control);
  fireEvent.click(
    await screen.findByText(label, {
      selector:
        ".ant-select-dropdown:not(.ant-select-dropdown-hidden):not(.ant-slide-up-leave) .ant-select-item-option-content > span",
    }),
  );
}

beforeEach(() => initI18n());

describe.each([false, true])("merged Type cell (mobile: %s)", (mobile) => {
  beforeEach(() => setMatchMediaMatches(MOBILE_LAYOUT_MEDIA_QUERY, mobile));

  it.each<CoreSheetType>(["holding-register", "input-register"])(
    "shows Scale only for decimal types in %s and preserves edit history",
    async (sheetType) => {
      const { sheet, host } = setup("hex", sheetType);
      render(<RegisterTable sheetId={sheet.sheetId} />);
      const type = await screen.findByRole("combobox", { name: "Type" });
      expect(screen.queryByRole("columnheader", { name: "Scale" })).toBeNull();
      expect(screen.queryByRole("combobox", { name: "Scale" })).toBeNull();
      await choose(type, "unsigned", "Unsigned Dec.");
      for (const scale of ["0.1", "0.01", "0.001", "0.0001", "1"]) {
        const control = await screen.findByRole("combobox", { name: "Scale" });
        expect(control.closest('[data-column-key="type"]')).toBe(
          type.closest('[data-column-key="type"]'),
        );
        await choose(control, scale, scale);
        expect(currentRow().dataType).toBe(
          scale === "1" ? "unsigned" : `unsigned-${scale}`,
        );
      }
      await choose(
        screen.getByRole("combobox", { name: "Scale" }),
        "0.01",
        "0.01",
      );
      await choose(type, "signed", "Signed Dec.");
      expect(currentRow().dataType).toBe("signed-0.01");
      await choose(type, "hex", "HEX");
      expect(screen.queryByRole("combobox", { name: "Scale" })).toBeNull();
      act(() => useAppStore.getState().undo());
      await screen.findByRole("combobox", { name: "Scale" });
      expect(currentRow().dataType).toBe("signed-0.01");
      act(() => useAppStore.getState().redo());
      expect(screen.queryByRole("combobox", { name: "Scale" })).toBeNull();
      await choose(type, "signed", "Signed Dec.");
      expect(currentRow().dataType).toBe("signed");
      expect(host.writeRow).not.toHaveBeenCalled();
      expect(host.readRow).not.toHaveBeenCalled();
    },
  );

  it("edits a child scale independently and restores it from the workspace", async () => {
    const { sheet, host } = setup();
    useAppStore.getState().commitRowAddress(currentRow().rowId, "100-101");
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Expand row" }));
    const controls = await screen.findAllByRole("combobox", { name: "Type" });
    const childType = controls[1];
    if (!childType) throw new Error("Missing child Type control");
    await choose(childType, "signed", "Signed Dec.");
    const scale = await screen.findByRole("combobox", { name: "Scale" });
    expect(scale.closest('[data-column-key="type"]')).toBe(
      childType.closest('[data-column-key="type"]'),
    );
    await choose(scale, "0.001", "0.001");
    expect(currentRow().dataType).toBe("hex");
    expect(currentRow().registers?.[0]?.dataType).toBe("signed-0.001");
    const restored = parseWorkspace(
      JSON.parse(serializeWorkspace(useAppStore.getState().workspace)),
    );
    if (!restored.ok) throw new Error("Workspace restore failed");
    view.unmount();
    useAppStore.setState({ workspace: restored.value });
    render(<RegisterTable sheetId={sheet.sheetId} />);
    if (screen.queryByRole("button", { name: "Expand row" })) {
      fireEvent.click(screen.getByRole("button", { name: "Expand row" }));
    }
    const restoredScale = await screen.findByRole("combobox", {
      name: "Scale",
    });
    expect(
      restoredScale.closest('[data-column-key="type"]')?.textContent,
    ).toContain("0.001");
    expect(currentRow().registers?.[0]?.dataType).toBe("signed-0.001");
    expect(host.writeRow).not.toHaveBeenCalled();
  });

  it("ignores the old Scale column and clamps a saved narrow Type width", async () => {
    const { sheet } = setup("unsigned-0.0001");
    useAppStore
      .getState()
      .setSheetColumnOrder(sheet.sheetId, ["scale", "type", "data"]);
    useAppStore
      .getState()
      .setSheetColumnWidths(sheet.sheetId, { type: 72, scale: 240 });
    render(<RegisterTable sheetId={sheet.sheetId} />);
    const scale = await screen.findByRole("combobox", { name: "Scale" });
    expect(scale.closest('[data-column-key="type"]')?.textContent).toContain(
      "0.0001",
    );
    const header = screen.getByRole("columnheader", { name: "Type" });
    const headerIndex = screen.getAllByRole("columnheader").indexOf(header);
    const column = document.querySelectorAll("table colgroup col")[headerIndex];
    expect(column?.getAttribute("style")).toContain("width: 160px");
    expect(screen.queryByRole("columnheader", { name: "Scale" })).toBeNull();
    const headers = screen
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(headers.indexOf("Type")).toBeLessThan(headers.indexOf("Data"));
    expect(currentRow().dataType).toBe("unsigned-0.0001");
  });

  it.each([
    "hex",
    "binary",
    "string",
    "bool",
    "float32",
    "float64",
    "unix-timestamp",
    "example:word",
    "signed-custom",
  ])("does not render a Scale control for saved %s", async (dataType) => {
    const { sheet } = setup(dataType);
    render(<RegisterTable sheetId={sheet.sheetId} />);
    await screen.findByRole("combobox", { name: "Type" });
    expect(screen.queryByRole("combobox", { name: "Scale" })).toBeNull();
    expect(currentRow().dataType).toBe(dataType);
  });
});
