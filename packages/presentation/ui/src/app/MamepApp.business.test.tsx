import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createDefaultTcpProfile, createEmptyWorkspace } from "@mamep2026/domain";
import { MamepApp } from "./MamepApp";
import { useAppStore } from "../state/app-store";
import { initI18n } from "../i18n";
import { makeHost } from "../test/make-app-host";

beforeEach(() => {
  initI18n();
  const workspace = createEmptyWorkspace();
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

describe("顶栏连接设置", () => {
  it("在线显示实际端点，断开后恢复配置的 TCP 目标", () => {
    const { host } = makeHost({}, { platform: "electron" });
    const workspace = useAppStore.getState().workspace;
    const profile = { ...createDefaultTcpProfile(), host: "192.168.1.42", port: 502 };
    vi.mocked(host.getCommProperties).mockReturnValue({
      ...host.getCommProperties(),
      protocol: "tcp",
      portLabel: "127.0.0.1:1502",
      connectionState: "connected",
    });
    vi.mocked(host.getConnectionState).mockReturnValue("connected");
    useAppStore.setState({
      host,
      workspace: { ...workspace, connectionProfiles: [profile] },
      connectionState: "connected",
    });
    render(<MamepApp />);
    const target = screen.getByRole("button", { name: "Connection Settings" });
    expect(target.getAttribute("aria-description")).toBe("127.0.0.1:1502 · Modbus TCP · Online");
    act(() => useAppStore.setState({ connectionState: "disconnected" }));
    expect(target.getAttribute("aria-description")).toBe("192.168.1.42:502 · Modbus TCP · Offline");
    expect(target.textContent).toContain("192.168.1.42:502");
    expect(target.textContent).toContain("TCP");
  });

  it("串口标识不可读时显示通用名称，点击设置不会断开设备", async () => {
    const { host } = makeHost();
    vi.mocked(host.getCommProperties).mockReturnValue({
      ...host.getCommProperties(),
      portLabel: "USB unknown:unknown",
      connectionState: "connected",
    });
    vi.mocked(host.getConnectionState).mockReturnValue("connected");
    useAppStore.setState({ host, connectionState: "connected" });
    render(<MamepApp />);
    const target = screen.getByRole("button", { name: "Connection Settings" });
    expect(target.getAttribute("aria-description")).toBe("Serial device · Modbus RTU · Online");
    fireEvent.click(target);
    await waitFor(() => expect(useAppStore.getState().connectionModalOpen).toBe(true));
    expect(host.disconnect).not.toHaveBeenCalled();
  });
});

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
