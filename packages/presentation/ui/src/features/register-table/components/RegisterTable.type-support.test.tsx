import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserCapabilities,
  createEmptyRow,
  createEmptyWorkspace,
  createRegisterSheet,
  ok,
  type CoreSheetType,
  type DataType,
} from "@mamep2026/domain";
import { rowDataTypeError } from "@mamep2026/register-table";
import { useAppStore } from "../../../state/app-store";
import { initI18n } from "../../../i18n";
import { MOBILE_LAYOUT_MEDIA_QUERY } from "../../../shared/layout/breakpoints";
import { setMatchMediaMatches } from "../../../test/match-media";
import { makeHost } from "../../../test/make-app-host";
import { readRowById, writeRowById } from "../rows/row-io";
import { RegisterTable } from "./RegisterTable";
import { RegisterTypePicker } from "./RegisterTypePicker";
import { AllowedTypeOptionsContext } from "../editing/allowed-type-options";
import { HiddenTypeOptionsContext } from "../editing/hidden-type-options";
import { App as AntApp } from "antd";
import { parseWorkspace, serializeWorkspace } from "@mamep2026/workspace";
import {
  createDataTypeResolver,
  restrictDataTypeResolver,
} from "@mamep2026/data-conversion";

function setup(type: CoreSheetType, dataType?: DataType) {
  const workspace = createEmptyWorkspace();
  const sheet = createRegisterSheet("Contract", 0, type);
  const row = {
    ...createEmptyRow(type),
    ...(dataType === undefined ? {} : { dataType }),
    cellText: "0001",
  };
  sheet.rows = [row];
  workspace.sheets = [sheet];
  workspace.activeSheetId = sheet.sheetId;
  const { host } = makeHost({protocolExtensions: browserCapabilities.protocolExtensions});
  useAppStore.setState({ ...useAppStore.getInitialState(), workspace, host });
  useAppStore.getState().commitRowAddress(row.rowId, "100");
  return { sheet, row, host };
}

function currentRow() {
  const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
  if (row === undefined) throw new Error("missing fixture row");
  return row;
}

beforeEach(() => initI18n());

it("keeps a saved type visible while the plugin hides its menu option", async () => {
  const change = vi.fn();
  const picker = (
    <RegisterTypePicker
      options={[{ value: "bool", label: "Bool" }, { value: "hex", label: "HEX" }]}
      dataType="bool" label="Type" scaleLabel="Scale" onChange={change}
    />
  );
  const { rerender } = render(
    <HiddenTypeOptionsContext.Provider value={["bool"]}>{picker}</HiddenTypeOptionsContext.Provider>,
  );
  const trigger = screen.getByRole("combobox", { name: "Type" });
  expect(trigger.textContent).toContain("Bool");
  fireEvent.click(trigger);
  await screen.findByRole("menuitemcheckbox", { name: "HEX" });
  expect(screen.queryByRole("menuitemcheckbox", { name: "Bool" })).toBeNull();
  rerender(<HiddenTypeOptionsContext.Provider value={undefined}>{picker}</HiddenTypeOptionsContext.Provider>);
  await screen.findByRole("menuitemcheckbox", { name: "Bool" });
  expect(change).not.toHaveBeenCalled();
});

it("offers only allowed types and scale factors", async () => {
  const picker = (
    <RegisterTypePicker
      options={[
        { value: "hex", label: "HEX" },
        { value: "unsigned", label: "Unsigned Dec." },
        { value: "signed", label: "Signed Dec." },
        { value: "binary", label: "Binary" },
      ]}
      dataType="hex"
      label="Type"
      scaleLabel="Scale"
      onChange={() => {}}
    />
  );
  render(
    <AllowedTypeOptionsContext.Provider value={["hex", "unsigned"]}>
      {picker}
    </AllowedTypeOptionsContext.Provider>,
  );
  fireEvent.click(screen.getByRole("combobox", { name: "Type" }));
  await screen.findByRole("menuitemcheckbox", { name: "HEX" });
  expect(
    screen.getByRole("menuitemcheckbox", { name: "Unsigned Dec." }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("menuitemcheckbox", { name: "Signed Dec." }),
  ).toBeNull();
  expect(screen.queryByRole("menuitemcheckbox", { name: "Binary" })).toBeNull();
  fireEvent.click(
    screen.getByRole("menuitemcheckbox", { name: "Unsigned Dec." }),
  );
  await screen.findByRole("menuitemcheckbox", { name: "Scale ×1" });
  expect(
    screen.queryByRole("menuitemcheckbox", { name: "Scale ×0.1" }),
  ).toBeNull();
});

it("keeps a saved type visible when the allowlist excludes it", async () => {
  render(
    <AllowedTypeOptionsContext.Provider value={["hex", "unsigned"]}>
      <RegisterTypePicker
        options={[
          { value: "hex", label: "HEX" },
          { value: "signed", label: "Signed Dec." },
        ]}
        dataType="signed"
        label="Type"
        scaleLabel="Scale"
        onChange={() => {}}
      />
    </AllowedTypeOptionsContext.Provider>,
  );
  const trigger = screen.getByRole("combobox", { name: "Type" });
  expect(trigger.textContent).toContain("Signed Dec.");
  fireEvent.click(trigger);
  await screen.findByRole("menuitemcheckbox", { name: "HEX" });
  expect(
    screen.queryByRole("menuitemcheckbox", { name: "Signed Dec." }),
  ).toBeNull();
});

describe.each([false, true])("type support (mobile: %s)", (mobile) => {
  beforeEach(() => setMatchMediaMatches(MOBILE_LAYOUT_MEDIA_QUERY, mobile));

  it("keeps invalid bit ranges visible without offering word type selectors", async () => {
    const { sheet, row } = setup("coil", "hex");
    useAppStore.getState().commitRowAddress(row.rowId, "100-101");
    render(<RegisterTable sheetId={sheet.sheetId} />);
    const repair = await screen.findByRole("button", {
      name: "Change to Bool",
    });
    expect(screen.queryAllByRole("combobox", { name: "Type" })).toHaveLength(0);
    fireEvent.click(repair);
    expect(currentRow().registerCount).toBe(2);
    expect(rowDataTypeError("coil", currentRow())?.code).toBe(
      "DATA_INVALID_REGISTER_COUNT",
    );
  });

  it.each<CoreSheetType>(["coil", "discrete-input"])(
    "hides Type and Scale and uses Bool values for %s",
    async (type) => {
      const { sheet, row } = setup(type);
      useAppStore.getState().commitCellText(row.rowId, "1");
      useAppStore.getState().setSheetColumnOrder(sheet.sheetId, ["type", "scale", "data"]);
      render(<RegisterTable sheetId={sheet.sheetId} />);
      await screen.findByRole("columnheader", { name: "Data" });
      expect(screen.queryByRole("columnheader", { name: "Type" })).toBeNull();
      expect(screen.queryByText("Bool")).toBeNull();
      expect(currentRow().dataType).toBe("bool");
      expect(currentRow().cellText).toBe("1");
      expect(screen.queryByRole("combobox", { name: "Type" })).toBeNull();
      expect(screen.queryByRole("columnheader", { name: "Scale" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Change to Bool" }),
      ).toBeNull();
    },
  );

  it.each<CoreSheetType>(["holding-register", "input-register"])(
    "hides Bool from %s",
    async (type) => {
      const { sheet } = setup(type);
      render(<RegisterTable sheetId={sheet.sheetId} />);
      const control = await screen.findByRole("combobox", { name: "Type" });
      fireEvent.click(control);
      await screen.findByRole("menuitemcheckbox", { name: "Floating point" });
      expect(screen.queryByRole("menuitemcheckbox", { name: "Bool" })).toBeNull();
    },
  );

  it("repairs an old bit row only on request and supports undo", async () => {
    const { sheet, host } = setup("discrete-input", "hex");
    render(<RegisterTable sheetId={sheet.sheetId} />);
    const repair = await screen.findByRole("button", {
      name: "Change to Bool",
    });
    expect(screen.queryByRole("columnheader", { name: "Type" })).toBeNull();
    expect(repair.closest('[data-column-key="data"]')).not.toBeNull();
    expect(currentRow().dataType).toBe("hex");
    expect(currentRow().cellText).toBe("0001");
    fireEvent.click(repair);
    await waitFor(() => expect(currentRow().dataType).toBe("bool"));
    expect(currentRow().cellText).toBe("1");
    expect(host.writeRow).not.toHaveBeenCalled();
    act(() => useAppStore.getState().undo());
    await screen.findByRole("button", { name: "Change to Bool" });
    expect(currentRow().dataType).toBe("hex");
    expect(currentRow().cellText).toBe("0001");
    act(() => useAppStore.getState().redo());
    expect(currentRow().dataType).toBe("bool");
  });
});

describe("store and communication guards", () => {
  it("stops an active Trace when its plugin type becomes unavailable", () => {
    const { row, host } = setup("holding-register", "example:word");
    const resolver = createDataTypeResolver();
    resolver.register("example:word", {
      unitCount: 1,
      parse: () => ok({ units: [1] }),
      format: (units) => String(units[0]),
    });
    const store = useAppStore.getState();
    store.setDataTypeResolver(
      restrictDataTypeResolver(resolver, ["example:word"]),
    );
    useAppStore.setState({ connectionState: "connected" });
    store.openTraceWindow(row.rowId);
    store.setTracePlaying(row.rowId, true);
    expect(store.bindTrace(row.rowId)).not.toBeNull();
    store.setDataTypeResolver(restrictDataTypeResolver(resolver, []));
    expect(host.traceStop).toHaveBeenCalledWith(row.rowId);
    expect(useAppStore.getState().traceWindows[row.rowId]?.binding).toBeNull();
    expect(store.bindTrace(row.rowId)).toBeNull();
  });

  it("retains incompatible persisted rows without changing the workspace format", () => {
    setup("coil", "hex");
    const saved = serializeWorkspace(useAppStore.getState().workspace);
    const loaded = parseWorkspace(JSON.parse(saved));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) throw new Error(loaded.error.code);
    useAppStore.getState().setWorkspace(loaded.value);
    expect(currentRow().dataType).toBe("hex");
    expect(currentRow().cellText).toBe("0001");
    expect(rowDataTypeError("coil", currentRow())?.code).toBe(
      "DATA_TYPE_TABLE_MISMATCH",
    );
  });

  it("marks incompatible rows as skipped in Read All and retains valid addresses", async () => {
    setMatchMediaMatches(MOBILE_LAYOUT_MEDIA_QUERY, false);
    const { sheet, host } = setup("coil", "hex");
    const store = useAppStore.getState();
    store.addRow(sheet.sheetId);
    const validRow = useAppStore.getState().workspace.sheets[0]?.rows[1];
    if (validRow === undefined) throw new Error("missing valid row");
    store.commitRowAddress(validRow.rowId, "101");
    useAppStore.setState({ connectionState: "connected" });
    vi.mocked(host.readAllRows).mockReturnValue({
      cancel: vi.fn(),
      promise: Promise.resolve(
        ok({
          batchId: "types",
          totalRows: 2,
          eligibleRows: 1,
          successCount: 1,
          failureCount: 0,
          skippedCount: 1,
          cancelledCount: 0,
          startedAt: 0,
          completedAt: 1,
          durationMs: 1,
        }),
      ),
    });
    render(
      <AntApp>
        <RegisterTable sheetId={sheet.sheetId} />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Comm" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Read All/ }));
    await waitFor(() => expect(host.readAllRows).toHaveBeenCalled());
    const sent = vi.mocked(host.readAllRows).mock.calls[0]?.[0];
    expect(sent?.map((row) => row.address)).toEqual([null, 101]);
    expect(currentRow().dataType).toBe("hex");
    expect(currentRow().cellText).toBe("0001");
  });

  it("rejects unsupported Store selections and keeps invalid repaired values", () => {
    const { row } = setup("coil", "hex");
    const store = useAppStore.getState();
    store.updateRow(row.rowId, (value) => ({ ...value, cellText: "0002" }));
    store.setRowDataType(row.rowId, "signed");
    expect(currentRow().dataType).toBe("hex");
    store.setRowDataType(row.rowId, "bool");
    expect(currentRow().cellText).toBe("0002");
    expect(store.commitCellText(row.rowId, "2").ok).toBe(false);
    expect(currentRow().cellText).toBe("2");
    expect(store.commitCellText(row.rowId, "1").ok).toBe(true);
  });

  it("blocks invalid rows before calling the Host", async () => {
    const { sheet, row, host } = setup("coil", "hex");
    const deps = {
      updateRow: vi.fn(),
      recordManualResult: vi.fn(),
      appendMessage: vi.fn(),
    };
    await readRowById(host, row.rowId, deps);
    await writeRowById(host, sheet.sheetId, row.rowId, deps);
    expect(host.readRow).not.toHaveBeenCalled();
    expect(host.writeRow).not.toHaveBeenCalled();
    expect(deps.recordManualResult).toHaveBeenCalledWith(
      row.rowId,
      expect.objectContaining({ ok: false }),
      "read",
    );
    expect(currentRow().cellText).toBe("0001");
  });

  it.each<CoreSheetType>(["input-register", "discrete-input"])(
    "blocks writes to %s",
    async (type) => {
      const { sheet, row, host } = setup(type);
      await writeRowById(host, sheet.sheetId, row.rowId, {
        updateRow: vi.fn(),
        recordManualResult: vi.fn(),
        appendMessage: vi.fn(),
      });
      expect(host.writeRow).not.toHaveBeenCalled();
    },
  );

  it("ignores a manual result after its row becomes incompatible", async () => {
    const { row, host } = setup("coil");
    let finish: ((value: ReturnType<typeof ok<number>>) => void) | undefined;
    vi.mocked(host.readRow).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const deps = { updateRow: vi.fn(), recordManualResult: vi.fn() };
    const pending = readRowById(host, row.rowId, deps);
    useAppStore
      .getState()
      .updateRow(row.rowId, (value) => ({ ...value, dataType: "hex" }));
    if (finish === undefined) throw new Error("Host was not called");
    finish(ok(1));
    await pending;
    expect(deps.updateRow).not.toHaveBeenCalled();
    expect(deps.recordManualResult).not.toHaveBeenCalled();
  });

  it("uses Bool for all insertion paths and preserves restored invalid rows", () => {
    const { row, sheet } = setup("coil", "hex");
    const store = useAppStore.getState();
    store.addRow(sheet.sheetId);
    store.insertRowBefore(sheet.sheetId, row.rowId);
    store.insertRowAfter(sheet.sheetId, row.rowId);
    const rows = useAppStore.getState().workspace.sheets[0]?.rows ?? [];
    expect(
      rows
        .filter((value) => value.rowId !== row.rowId)
        .every((value) => value.dataType === "bool"),
    ).toBe(true);
    const original = rows.find((value) => value.rowId === row.rowId);
    if (original === undefined) throw new Error("missing original");
    expect(original.dataType).toBe("hex");
    expect(rowDataTypeError("coil", original)?.code).toBe(
      "DATA_TYPE_TABLE_MISMATCH",
    );
  });
});
