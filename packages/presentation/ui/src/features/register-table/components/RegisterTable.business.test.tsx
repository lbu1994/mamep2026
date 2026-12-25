import { chooseRegisterType } from "../../../test/register-type-menu";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { App as AntApp } from "antd";
import {
  CORE_TABLE_TYPES,
  createRegisterSheet,
  createEmptyWorkspace,
  createMamepError,
  fail,
  ok,
} from "@mamep2026/domain";
import { useAppStore } from "../../../state/app-store";
import { initI18n } from "../../../i18n";
import { makeHost } from "../../../test/make-app-host";
import { RegisterTable } from "./RegisterTable";

beforeEach(() => {
  initI18n();
  const workspace = createEmptyWorkspace();
  for (const { id } of CORE_TABLE_TYPES) {
    if (id !== "holding-register") {
      workspace.sheets.push(createRegisterSheet(id, workspace.sheets.length, id));
    }
  }
  for (const sheet of workspace.sheets) sheet.rows = sheet.rows.slice(0, 3);
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    workspace,
    connectionState: "connected",
    loaded: true,
    pluginsReady: true,
  });
});

function prepare(type = "holding-register") {
  const sheet = useAppStore
    .getState()
    .workspace.sheets.find((candidate) => candidate.type === type);
  const row = sheet?.rows[0];
  if (sheet === undefined || row === undefined)
    throw new Error("Missing test row.");
  const { host } = makeHost({
    protocolExtensions: [
      "modbus-basic-tables:coil",
      "modbus-basic-tables:discrete-input",
      "modbus-basic-tables:input-register",
    ],
  });
  useAppStore.setState({ host, activeSheetId: sheet.sheetId });
  useAppStore.getState().commitRowAddress(row.rowId, "0");
  return { host, sheet, row };
}

function mount(sheetId: Parameters<typeof RegisterTable>[0]["sheetId"]) {
  return render(
    <AntApp>
      <RegisterTable sheetId={sheetId} />
    </AntApp>,
  );
}

function cell(column: string, index = 0): HTMLElement {
  const element = document.querySelectorAll<HTMLElement>(
    `[data-register-cell="${column}"]`,
  )[index];
  if (element === undefined) throw new Error(`Missing ${column} cell.`);
  return element;
}

function edit(column: string, text: string) {
  fireEvent.click(cell(column));
  fireEvent.change(cell(column), { target: { value: text } });
  fireEvent.keyDown(cell(column), { key: "Enter" });
}

it("F9 displays a batch summary and is suppressed while Settings is open", async () => {
  const { host, sheet } = prepare();
  vi.mocked(host.readAllRows).mockReturnValue({
    cancel: vi.fn(),
    promise: Promise.resolve(
      ok({
        batchId: "batch",
        totalRows: 3,
        eligibleRows: 1,
        successCount: 1,
        failureCount: 0,
        skippedCount: 2,
        cancelledCount: 0,
        startedAt: 0,
        completedAt: 10,
        durationMs: 10,
      }),
    ),
  });
  mount(sheet.sheetId);
  fireEvent.keyDown(window, { key: "F9" });
  await waitFor(() =>
    expect(document.querySelector(".read-all-result")).not.toBeNull(),
  );
  expect(host.readAllRows).toHaveBeenCalledOnce();
  expect(useAppStore.getState().messages.at(-1)).toMatchObject({
    messageKey: "table.batchSummary",
    params: { success: 1, failure: 0, skipped: 2, cancelled: 0 },
  });
  act(() => useAppStore.setState({ settingsModalOpen: true }));
  fireEvent.keyDown(window, { key: "F9" });
  expect(host.readAllRows).toHaveBeenCalledOnce();
});

describe("basic table UI routes", () => {
  it.each([
    ["coil", 1, "1"],
    ["discrete-input", 1, "1"],
    ["input-register", 0x1234, "1234"],
  ] as const)(
    "reads %s through its route and preserves data on timeout",
    async (type, value, text) => {
      const { host, sheet, row } = prepare(type);
      vi.mocked(host.readRow)
        .mockResolvedValueOnce(ok(value))
        .mockResolvedValueOnce(
          fail(
            createMamepError({
              code: "REQUEST_TIMEOUT",
              category: "timeout",
              userMessageKey: "errors.requestTimeout",
              technicalMessage: "Test timeout.",
            }),
          ),
        );
      mount(sheet.sheetId);
      const read = screen.getAllByRole("button", { name: /^Read row / })[0];
      if (read === undefined) throw new Error("Missing read button.");
      fireEvent.click(read);
      await waitFor(() => expect(cell("data").textContent).toBe(text));
      expect(host.readRow).toHaveBeenCalledWith(
        expect.objectContaining({ rowId: row.rowId }),
        {
          protocol: `modbus-basic-tables:${type}`,
          unitAddress: 1,
          addressTransform: null,
        },
      );
      fireEvent.click(read);
      await waitFor(() =>
        expect(useAppStore.getState().rowResults[row.rowId]?.messageKey).toBe(
          "errors.requestTimeout",
        ),
      );
      expect(cell("data").textContent).toBe(text);
      if (type !== "coil") {
        expect(
          screen.queryAllByRole("button", { name: /^Write row / }),
        ).toHaveLength(0);
        expect(
          screen.queryByRole("columnheader", { name: "Write" }),
        ).toBeNull();
        expect(host.writeRow).not.toHaveBeenCalled();
      } else {
        expect(screen.queryByRole("combobox", { name: "Type" })).toBeNull();
        expect(sheet.rows[0]?.dataType).toBe("bool");
        await waitFor(() =>
          expect(screen.queryByRole("combobox", { name: "Scale" })).toBeNull(),
        );
        vi.mocked(host.writeRow).mockResolvedValue(
          ok({ kind: "write-succeeded-no-verify" }),
        );
        edit("data", "0");
        await waitFor(() =>
          expect(
            useAppStore
              .getState()
              .workspace.sheets.find(
                (candidate) => candidate.sheetId === sheet.sheetId,
              )?.rows[0]?.cellText,
          ).toBe("0"),
        );
        const write = screen.getAllByRole("button", { name: /^Write row / })[0];
        if (write === undefined) throw new Error("Missing write button.");
        fireEvent.click(write);
        await waitFor(() =>
          expect(host.writeRow).toHaveBeenCalledWith(
            expect.objectContaining({ cellText: "0" }),
            expect.anything(),
            {
              protocol: "modbus-basic-tables:coil",
              unitAddress: 1,
              addressTransform: null,
            },
          ),
        );
      }
    },
  );
});

describe("range editing", () => {
  it("switches scale availability and rejects an invalid unsigned width before sending", async () => {
    const { host, sheet } = prepare();
    mount(sheet.sheetId);
    await waitFor(() =>
      expect(screen.queryByRole("combobox", { name: "Scale" })).toBeNull(),
    );
    edit("address", "0-1");
    await waitFor(() =>
      expect(
        useAppStore.getState().workspace.sheets[0]?.rows[0]?.registerCount,
      ).toBe(2),
    );
    const typeCell = cell("type").closest<HTMLElement>('[data-column-key="type"]');
    if (!typeCell) throw new Error("Missing type cell");
    await chooseRegisterType(typeCell, "Unsigned Dec.", "1");
    expect(typeCell.textContent).toContain("Unsigned Dec. ×1");
    edit("address", "0-2");
    await waitFor(() =>
      expect(cell("type").closest(".ant-select-status-error")).not.toBeNull(),
    );
    expect(
      screen.getAllByRole("button", { name: /^Read row / })[0],
    ).toHaveProperty("disabled", true);
    expect(
      screen.getAllByRole("button", { name: /^Write row / })[0],
    ).toHaveProperty("disabled", true);
    expect(host.readRow).not.toHaveBeenCalled();
    edit("address", "0-1");
    await waitFor(() =>
      expect(cell("type").closest(".ant-select-status-error")).toBeNull(),
    );
    expect(
      screen.getAllByRole("button", { name: /^Read row / })[0],
    ).toHaveProperty("disabled", false);
    await chooseRegisterType(typeCell, "HEX");
    await waitFor(() =>
      expect(screen.queryByRole("combobox", { name: "Scale" })).toBeNull(),
    );
  });

  it("updates expanded children after parent edits and sends the edited range", async () => {
    const { host, sheet, row } = prepare();
    useAppStore.getState().commitRowAddress(row.rowId, "0-1");
    vi.mocked(host.readRow).mockResolvedValue(ok([0x1111, 0x2222]));
    vi.mocked(host.writeRow).mockResolvedValue(
      ok({ kind: "write-succeeded-no-verify" }),
    );
    mount(sheet.sheetId);
    const read = screen.getAllByRole("button", { name: /^Read row / })[0];
    if (read === undefined) throw new Error("Missing read button.");
    fireEvent.click(read);
    await waitFor(() => expect(cell("data").textContent).toBe("1111 2222"));
    fireEvent.click(screen.getByRole("button", { name: "Expand row" }));
    expect(cell("data", 1).textContent).toBe("1111");
    expect(cell("data", 2).textContent).toBe("2222");
    edit("data", "FFFF 0000");
    await waitFor(() => expect(cell("data", 1).textContent).toBe("FFFF"));
    expect(cell("data", 2).textContent).toBe("0000");
    const write = screen.getAllByRole("button", { name: /^Write row / })[0];
    if (write === undefined) throw new Error("Missing write button.");
    fireEvent.click(write);
    await waitFor(() =>
      expect(host.writeRow).toHaveBeenCalledWith(
        expect.objectContaining({
          cellText: "FFFF 0000",
          registerCount: 2,
          registerValues: [{ value: 65535 }, { value: 0 }],
        }),
        expect.anything(),
        expect.anything(),
      ),
    );
  });
});

describe("clipboard entry points", () => {
  for (const entry of ["keyboard", "menu"] as const) {
    for (const writeFails of [false, true]) {
      it(`${entry} copies and repeatedly pastes a selected range when writeFails=${writeFails}`, async () => {
        const { host, sheet, row } = prepare();
        useAppStore.getState().commitRowAddress(row.rowId, "0-1");
        useAppStore.getState().commitCellText(row.rowId, "1234 ABCD");
        useAppStore.setState({
          selectedRowIds: [row.rowId],
          undoStack: [],
          redoStack: [],
        });
        let clipboard = "Name,Address,Data,Type,Comment\nOld,99,0001,hex,Stale";
        vi.mocked(host.copyTextToClipboard).mockImplementation(async (text) => {
          if (writeFails)
            return fail(
              createMamepError({
                code: "CLIPBOARD_UNAVAILABLE",
                category: "permission",
                userMessageKey: "errors.clipboardUnavailable",
                technicalMessage: "Denied.",
              }),
            );
          clipboard = text;
          return ok(undefined);
        });
        vi.mocked(host.readTextFromClipboard).mockImplementation(async () =>
          ok(clipboard),
        );
        mount(sheet.sheetId);
        async function command(name: "Copy" | "Paste") {
          if (entry === "keyboard")
            fireEvent.keyDown(window, {
              key: name === "Copy" ? "c" : "v",
              ctrlKey: true,
            });
          else {
            const handle = screen.getAllByRole("checkbox", {
              name: /drag to reorder/i,
            })[0];
            if (handle === undefined) throw new Error("Missing row handle.");
            fireEvent.contextMenu(handle);
            fireEvent.click(
              await screen.findByRole("menuitem", { name: new RegExp(name) }),
            );
          }
        }
        await command("Copy");
        await waitFor(() =>
          expect(host.copyTextToClipboard).toHaveBeenCalledOnce(),
        );
        expect(
          vi.mocked(host.copyTextToClipboard).mock.calls[0]?.[0],
        ).toContain("0-1");
        for (const count of [4, 5]) {
          await command("Paste");
          await waitFor(() =>
            expect(
              useAppStore
                .getState()
                .workspace.sheets.find(
                  (candidate) => candidate.sheetId === sheet.sheetId,
                )?.rows,
            ).toHaveLength(count),
          );
        }
        const pasted = useAppStore
          .getState()
          .workspace.sheets.find(
            (candidate) => candidate.sheetId === sheet.sheetId,
          )?.rows;
        expect(pasted?.[2]?.rowId).toBe(row.rowId);
        expect(
          pasted
            ?.slice(0, 2)
            .map((value) => [value.registerCount, value.cellText]),
        ).toEqual([
          [2, "1234 ABCD"],
          [2, "1234 ABCD"],
        ]);
        act(() => {
          useAppStore.getState().undo();
          useAppStore.getState().undo();
        });
        expect(
          useAppStore
            .getState()
            .workspace.sheets.find(
              (candidate) => candidate.sheetId === sheet.sheetId,
            )?.rows,
        ).toHaveLength(3);
        act(() => {
          useAppStore.getState().redo();
          useAppStore.getState().redo();
        });
        expect(
          useAppStore
            .getState()
            .workspace.sheets.find(
              (candidate) => candidate.sheetId === sheet.sheetId,
            )
            ?.rows.map(({ updatedAt: _updatedAt, ...fields }) => fields),
        ).toEqual(
          pasted?.map(({ updatedAt: _updatedAt, ...fields }) => fields),
        );
      });
    }
  }
});
