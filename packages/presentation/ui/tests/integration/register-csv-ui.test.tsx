import { beforeEach, describe, it, expect, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { App } from "antd";
import { createEmptyWorkspace, ok } from "@mamep2026/domain";
import { useAppStore } from "../../src/state/app-store";
import { initI18n } from "../../src/i18n";
import { makeHost } from "../../src/test/make-app-host";
import { RegisterTable } from "../../src/features/register-table/components/RegisterTable";
import {
  openRegisterMenu,
  sheetId,
} from "../../src/features/register-table/components/RegisterTable.test-utils";

const content = "Name,Address,Type,Data,Extra\nMotor,99999,unsigned,abc,1\n";
const get = useAppStore.getState;
beforeEach(() => {
  initI18n();
  const workspace = createEmptyWorkspace();
  const first = workspace.sheets[0];
  if (!first) throw new Error("Missing test sheet");
  first.name = "Test";
  first.rows = first.rows.slice(0, 2);
  useAppStore.setState({
    workspace,
    activeSheetId: first.sheetId,
    host: null,
    selectedRowIds: [],
    undoStack: [],
    redoStack: [],
  });
});

async function open(host: ReturnType<typeof makeHost>["host"], action: RegExp) {
  useAppStore.setState({ host });
  render(
    <App>
      <RegisterTable sheetId={sheetId()} />
    </App>,
  );
  await openRegisterMenu("Table");
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}
async function dialog() {
  return within(await screen.findByRole("dialog", {}, { timeout: 4000 }));
}

describe("Register CSV menu and preview", () => {
  it("previews desktop CSV, disables insert and leaves the workspace intact on cancel", async () => {
    const { host } = makeHost({ workspaceImport: "file" });
    vi.mocked(host.openTextFile).mockResolvedValue(
      ok({ content, fileName: "Meter.csv" }),
    );
    const original = get().workspace;
    await open(host, /Import CSV/);
    await screen.findByText("Import summary", {}, { timeout: 4000 });
    const modal = await dialog();
    expect(host.openTextFile).toHaveBeenCalledWith({
      format: "csv",
      suggestedName: "registers.csv",
    });
    expect(modal.getByRole("textbox")).toHaveProperty("value", "Meter");
    expect(modal.getByRole("radio", { name: /Insert/ })).toHaveProperty(
      "disabled",
      true,
    );
    expect(modal.getByText("Review 3 issues")).toBeTruthy();
    fireEvent.click(modal.getByRole("radio", { name: /Replace/ }));
    expect(modal.getByText(/This replaces all rows in Test/)).toBeTruthy();
    fireEvent.click(modal.getByRole("button", { name: "Cancel" }));
    expect(get().workspace).toBe(original);
    expect(get().undoStack).toHaveLength(0);
  });
  it("imports a browser upload after confirmation only", async () => {
    const { host } = makeHost();
    const before = get().workspace;
    await open(host, /Import CSV/);
    const file = new File([content], "Motor.csv", { type: "text/csv" });
    fireEvent.change(screen.getByTestId("register-csv-file"), {
      target: { files: [file] },
    });
    await screen.findByText("Import summary", {}, { timeout: 4000 });
    const modal = await dialog();
    expect(get().workspace).toBe(before);
    fireEvent.click(modal.getByRole("button", { name: "Import" }));
    const created = get().workspace.sheets.at(-1);
    expect(created?.name).toBe("Motor");
    expect(created?.rows).toHaveLength(1);
    expect(created?.rows[0]).toMatchObject({
      name: "Motor",
      addressValue: null,
      cellText: "",
    });
    expect(host.readRow).not.toHaveBeenCalled();
    expect(host.writeRow).not.toHaveBeenCalled();
  });
  it("defaults to simple and exports the entire current sheet", async () => {
    const { host } = makeHost();
    const first = get().workspace.sheets[0]?.rows[0];
    if (!first) throw new Error("Missing row");
    get().setRowName(first.rowId, "Visible");
    get().setSelectedRowIds([first.rowId]);
    useAppStore.setState({ host });
    render(
      <App>
        <RegisterTable sheetId={sheetId()} />
      </App>,
    );
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Visible" } });
    expect(screen.getByText("1 / 2 rows")).toBeTruthy();
    await openRegisterMenu("Table");
    fireEvent.click(await screen.findByRole("menuitem", { name: /Export CSV/ }));
    const modal = await dialog();
    expect(modal.getByRole("radio", { name: /Simple/ })).toHaveProperty(
      "checked",
      true,
    );
    fireEvent.click(modal.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(host.saveTextFile).toHaveBeenCalledTimes(1));
    expect(host.saveTextFile).toHaveBeenCalledWith({
      suggestedName: "Test.csv",
      mimeType: "text/csv",
      content:
        "\uFEFFName,Address(DEC),Data,Type,Comment\r\nVisible,,,hex,\r\n,,,hex,\r\n",
    });
  });
});

describe("Register CSV file results and localization", () => {
  it("reports unsupported file access without attempting to open a file", async () => {
    const { host } = makeHost({ workspaceImport: "unsupported" });
    await open(host, /Import CSV/);
    expect(
      await screen.findByText(/CSV file access is unavailable/),
    ).toBeTruthy();
    expect(host.openTextFile).not.toHaveBeenCalled();
  });
  it("blocks malformed files and keeps the original data", async () => {
    const { host } = makeHost({ workspaceImport: "file" });
    vi.mocked(host.openTextFile).mockResolvedValue(
      ok({ content: 'Name\n"Bad' }),
    );
    const before = get().workspace;
    await open(host, /Import CSV/);
    expect(await screen.findByText(/Invalid CSV structure/)).toBeTruthy();
    expect(get().workspace).toBe(before);
  });
  it("ignores a delayed native response after cancellation", async () => {
    const { host } = makeHost({ workspaceImport: "file" });
    let resolveFile: () => void = () => {
      throw new Error("Missing file request");
    };
    const pending = new Promise<Awaited<ReturnType<typeof host.openTextFile>>>(
      (resolve) => {
        resolveFile = () => resolve(ok({ content, fileName: "Old.csv" }));
      },
    );
    vi.mocked(host.openTextFile).mockReturnValue(pending);
    const original = get().workspace;
    await open(host, /Import CSV/);
    const modal = await dialog();
    fireEvent.click(modal.getByRole("button", { name: "Cancel" }));
    resolveFile();
    await pending;
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(get().workspace).toBe(original);
  });
  it("keeps export open on save failure and reports no success", async () => {
    const { host } = makeHost();
    vi.mocked(host.saveTextFile).mockRejectedValue(new Error("Cannot write"));
    await open(host, /Export CSV/);
    const modal = await dialog();
    fireEvent.click(modal.getByRole("button", { name: "Export" }));
    expect(await screen.findByText(/Could not read or save/)).toBeTruthy();
    expect(screen.queryByText("CSV exported.")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeTruthy();
  });
  it("rejects malformed UTF-8 before parsing", async () => {
    const { host } = makeHost();
    await open(host, /Import CSV/);
    const file = new File([new Uint8Array([0xff, 0xff])], "Bad.csv");
    fireEvent.change(screen.getByTestId("register-csv-file"), {
      target: { files: [file] },
    });
    expect(await screen.findByText(/Use a UTF-8 CSV file/)).toBeTruthy();
    expect(get().undoStack).toHaveLength(0);
  });
  it("uses the Chinese menu and treats a cancelled save as a cancellation", async () => {
    initI18n("zh-CN");
    const { host } = makeHost({ workspaceExport: "save-dialog" });
    vi.mocked(host.saveTextFile).mockResolvedValue(
      ok({ saved: false, filePath: null }),
    );
    useAppStore.setState({ host });
    render(
      <App>
        <RegisterTable sheetId={sheetId()} />
      </App>,
    );
    fireEvent.click(screen.getByRole("button", { name: "表格" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /导出 CSV/ }));
    const modal = await dialog();
    fireEvent.click(modal.getByRole("radio", { name: /完整模式/ }));
    fireEvent.click(modal.getByRole("button", { name: /导\s*出/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(vi.mocked(host.saveTextFile).mock.calls[0]?.[0].content).toContain(
      "#Format,Mamep Register Table",
    );
    expect(screen.queryByText("CSV 导出成功。")).toBeNull();
  });
});
