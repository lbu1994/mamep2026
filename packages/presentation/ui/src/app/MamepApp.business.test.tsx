import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createEmptyWorkspace } from "@mamep2026/domain";
import { ensureCoreSheets } from "../features/sheet/sheet-naming";
import { MamepApp } from "./MamepApp";
import { useAppStore } from "../state/app-store";
import { initI18n } from "../i18n";
import { makeHost } from "../test/make-app-host";

beforeEach(() => {
  initI18n();
  const workspace = ensureCoreSheets(createEmptyWorkspace());
  for (const sheet of workspace.sheets) sheet.rows = sheet.rows.slice(0, 1);
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    workspace,
    loaded: true,
    pluginsReady: true,
    hostStatus: "ready",
  });
});

function addHoldingSheets() {
  const store = useAppStore.getState();
  store.addSheet();
  store.addSheet();
  const workspace = useAppStore.getState().workspace;
  useAppStore.setState({
    workspace: {
      ...workspace,
      sheets: workspace.sheets.map((sheet) => ({
        ...sheet,
        rows: sheet.rows.slice(0, 1),
      })),
    },
  });
}

describe("application shortcuts", () => {
  it("cycles through open sheets in both directions and wraps at the ends", () => {
    addHoldingSheets();
    const sheets = useAppStore.getState().workspace.sheets;
    const first = sheets[0];
    const last = sheets.at(-1);
    if (first === undefined || last === undefined)
      throw new Error("Missing sheets.");
    useAppStore.getState().setActiveSheetId(first.sheetId);
    render(<MamepApp />);
    fireEvent.keyDown(window, { key: "[", ctrlKey: true });
    expect(useAppStore.getState().activeSheetId).toBe(last.sheetId);
    fireEvent.keyDown(window, { key: "]", ctrlKey: true });
    expect(useAppStore.getState().activeSheetId).toBe(first.sheetId);
    fireEvent.keyDown(window, { key: "]", ctrlKey: true });
    expect(useAppStore.getState().activeSheetId).toBe(sheets[1]?.sheetId);
  });

  it("disconnects on Ctrl+Enter and opens settings after the disconnected event", async () => {
    const { host } = makeHost();
    vi.mocked(host.getConnectionState).mockReturnValue("connected");
    useAppStore.setState({ host, connectionState: "connected" });
    render(<MamepApp />);
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(host.disconnect).toHaveBeenCalledOnce());
    act(() => useAppStore.setState({ connectionState: "disconnected" }));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await screen.findByText("Connection Settings", undefined, {
      timeout: 10000,
    });
    expect(useAppStore.getState().connectionModalOpen).toBe(true);
  });
});
