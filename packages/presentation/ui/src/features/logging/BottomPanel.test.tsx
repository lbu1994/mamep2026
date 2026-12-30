import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntApp } from "antd";
import { browserCapabilities } from "@mamep2026/domain";
import type {
  ApplicationMessage,
  CommunicationLogEntry,
} from "@mamep2026/logging";
import { initI18n } from "../../i18n";
import { useAppStore } from "../../state/app-store";
import type { AppHost, CommProperties } from "../../host/host";
import { BottomPanel } from "./BottomPanel";
import { PanelLauncher } from "../../app/PanelLauncher";
import { makeHost } from "../../test/make-app-host";

// BottomPanel 使用 App.useApp()（antd message），测试渲染必须包 <AntApp>。
function renderPanel(): ReturnType<typeof render> {
  return render(
    <AntApp>
      <BottomPanel />
    </AntApp>,
  );
}

describe("BottomPanel messages", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: useAppStore.getState().workspace,
      messages: [],
      commLog: [],
    });
  });

  it("translates known message keys instead of showing the raw key", () => {
    useAppStore.setState({
      messages: [
        {
          timestamp: Date.now(),
          level: "info",
          messageKey: "messages.appStarted",
          detail: null,
        },
      ],
    });
    renderPanel();
    expect(screen.getByText("Application started.")).toBeTruthy();
    expect(document.querySelector(".message-content__subject")).toBeNull();
    expect(screen.queryByText("messages.appStarted")).toBeNull();
  });

  it("插件成功消息保留正文和独立成功标签，导出时保留同一级别", async () => {
    const text = "Done <b>1</b>";
    const { host } = makeHost();
    useAppStore.setState({
      host,
      messages: [
        {
          timestamp: Date.now(),
          level: "success",
          messageKey: "plugins.notification",
          params: { subject: "Sample" },
          detail: text,
        },
      ],
    });
    renderPanel();
    expect(screen.getByText("Sample").className).toBe("message-content__subject");
    expect(screen.getByText(text).className).toBe("message-content__body");
    const tag = screen.getByText("success").closest(".log-row__level");
    expect(tag?.querySelector(".anticon-check-circle")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Export/i }));
    await waitFor(() => {
      expect(host.saveTextFile).toHaveBeenCalledWith({
        suggestedName: "messages.txt",
        mimeType: "text/plain",
        content: expect.stringContaining("SUCCESS  Sample · " + text),
      });
    });
  });

  it("renders interpolated params for parameterized messages", () => {
    useAppStore.setState({
      messages: [
        {
          timestamp: Date.now(),
          level: "info",
          messageKey: "messages.writeSucceeded",
          params: { address: "12AB" },
          detail: null,
        },
      ],
    });
    renderPanel();
    expect(screen.getByText("Write succeeded (12AB).")).toBeTruthy();
  });

  it("falls back to the raw text for unknown plugin keys", () => {
    useAppStore.setState({
      messages: [
        {
          timestamp: Date.now(),
          level: "info",
          messageKey: "plugin.custom.event",
          detail: null,
        },
      ],
    });
    renderPanel();
    expect(screen.getByText("plugin.custom.event")).toBeTruthy();
  });
});

describe("BottomPanel activeBottomTab 失效指向兜底（2026-09-17）", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({ host: null, messages: [], commLog: [] });
  });

  it("指向已不存在的页签（如插件卸载后残留 plugins）→ 回退 Messages 并纠正持久化", async () => {
    useAppStore.setState({
      workspace: {
        ...useAppStore.getState().workspace,
        panelLayout: {
          ...useAppStore.getState().workspace.panelLayout,
          activeBottomTab: "plugins",
        },
      },
    });

    renderPanel();

    // 不出现空内容区：活动页签回到 Messages。
    expect(screen.getByRole("tab", { selected: true }).textContent).toContain(
      "Messages",
    );
    // 纠正写回持久化（不残留无效值）。
    await waitFor(() => {
      expect(useAppStore.getState().workspace.panelLayout.activeBottomTab).toBe(
        "messages",
      );
    });
  });

  it("指向有效页签时不改动持久化值", () => {
    useAppStore.setState({
      workspace: {
        ...useAppStore.getState().workspace,
        panelLayout: {
          ...useAppStore.getState().workspace.panelLayout,
          activeBottomTab: "properties",
        },
      },
    });

    renderPanel();

    expect(screen.getByRole("tab", { selected: true }).textContent).toContain(
      "Comm Properties",
    );
    expect(useAppStore.getState().workspace.panelLayout.activeBottomTab).toBe(
      "properties",
    );
  });
});

describe("BottomPanel unseen error dot", () => {
  const errorMessage = (): ApplicationMessage => ({
    timestamp: Date.now(),
    level: "error",
    messageKey: "messages.deviceDisconnected",
    detail: null,
  });

  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: {
        ...useAppStore.getState().workspace,
        panelLayout: {
          ...useAppStore.getState().workspace.panelLayout,
          activeBottomTab: "commlog",
          bottomPanelCollapsed: false,
        },
      },
      messages: [],
      unreadPanelError: null,
      commLog: [],
    });
  });

  it("shows an antd Badge dot on the Messages tab when an unseen error arrives while on another tab", () => {
    useAppStore.getState().appendMessage(errorMessage());
    const { container } = renderPanel();
    expect(
      container.querySelector('.ant-badge-dot[data-show="true"]'),
    ).toBeTruthy();
  });

  it("隐藏时消息页也保留未读错误，恢复到消息页后再次隐藏不重复提醒", () => {
    useAppStore.setState({
      workspace: {
        ...useAppStore.getState().workspace,
        panelLayout: {
          ...useAppStore.getState().workspace.panelLayout,
          activeBottomTab: "messages",
          bottomPanelCollapsed: true,
        },
      },
    });
    useAppStore.getState().appendMessage(errorMessage());
    const launcher = <PanelLauncher visible onOpen={vi.fn()} />;
    const view = render(launcher);
    expect(view.container.querySelector(".panel-launcher__dot")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Expand panel" }).getAttribute("aria-description"))
      .toBe("Unread error");
    view.rerender(<AntApp><BottomPanel variant="drawer" visible={false} /></AntApp>);
    expect(useAppStore.getState().unreadPanelError).not.toBeNull();
    view.rerender(<AntApp><BottomPanel variant="drawer" visible /></AntApp>);
    view.rerender(launcher);
    expect(view.container.querySelector(".panel-launcher__dot")).toBeNull();
  });

  it("消息已满时仍能提示新错误，淘汰或清空错误后取消提示", () => {
    const info = { ...errorMessage(), level: "info" as const };
    const { appendMessage, clearMessages } = useAppStore.getState();
    useAppStore.setState({ messages: Array(2000).fill(info) });
    const error = errorMessage();
    appendMessage(error);
    expect(useAppStore.getState().messages).toHaveLength(2000);
    expect(useAppStore.getState().unreadPanelError).toBe(error);
    useAppStore.setState({ messages: [error, ...Array(1999).fill(info)] });
    appendMessage(info);
    expect(useAppStore.getState().unreadPanelError).toBeNull();
    appendMessage(error);
    clearMessages();
    expect(useAppStore.getState().unreadPanelError).toBeNull();
  });

  it("does not show the dot while the Messages tab is open", async () => {
    useAppStore.setState({
      workspace: {
        ...useAppStore.getState().workspace,
        panelLayout: {
          ...useAppStore.getState().workspace.panelLayout,
          activeBottomTab: "messages",
        },
      },
    });
    useAppStore.getState().appendMessage(errorMessage());
    const { container } = renderPanel();
    await waitFor(() => {
      expect(
        container.querySelector('.ant-badge-dot[data-show="true"]'),
      ).toBeNull();
    });
  });

  it("hides the dot after switching to the Messages tab", async () => {
    useAppStore.getState().appendMessage(errorMessage());
    const { container } = renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /Messages/i }));
    await waitFor(() => {
      expect(
        container.querySelector('.ant-badge-dot[data-show="true"]'),
      ).toBeNull();
    });
  });
});

describe("BottomPanel comm log", () => {
  let nextSeq = 0;
  const commEntry = (
    overrides: Partial<CommunicationLogEntry> = {},
  ): CommunicationLogEntry => ({
    seq: nextSeq++,
    timestamp: 1700000000000,
    direction: "request",
    bytesHex: "01 03 00 00 00 01 84 0A",
    protocol: "rtu",
    slaveAddress: 1,
    functionCode: 3,
    userAddress: 0,
    sentAddress: 0,
    quantity: 1,
    attempt: 1,
    status: "success",
    errorCode: null,
    exceptionCode: null,
    source: "row",
    durationMs: 5,
    ...overrides,
  });

  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: {
        ...useAppStore.getState().workspace,
        panelLayout: {
          ...useAppStore.getState().workspace.panelLayout,
          activeBottomTab: "commlog",
        },
      },
      messages: [],
      commLog: [],
    });
  });

  it("renders time, direction and raw bytes without function-code fields", () => {
    useAppStore.setState({
      commLog: [
        commEntry({
          direction: "request",
          bytesHex: "01 03 00 00 00 01 84 0A",
        }),
        commEntry({ direction: "response", bytesHex: "01 03 02 12 34 84 7B" }),
      ],
    });
    renderPanel();
    expect(screen.getByText("01 03 00 00 00 01 84 0A")).toBeTruthy();
    expect(screen.getByText("01 03 02 12 34 84 7B")).toBeTruthy();
    expect(screen.getByText("TX")).toBeTruthy();
    expect(screen.getByText("RX")).toBeTruthy();
    expect(screen.queryByText("Function")).toBeNull();
  });

  it("retains exactly the newest 10000 entries and clears them without changing messages", () => {
    const entries = Array.from({ length: 10000 }, (_, seq) =>
      commEntry({ seq }),
    );
    const messages = useAppStore.getState().messages;
    useAppStore.setState({ commLog: entries.slice(0, -1) });
    const last = entries.at(-1);
    if (last === undefined) throw new Error("Missing last log entry.");
    useAppStore.getState().appendCommLog(last);
    expect(useAppStore.getState().commLog).toEqual(entries);
    for (const seq of [10000, 10001])
      useAppStore.getState().appendCommLog(commEntry({ seq }));
    expect(useAppStore.getState().commLog.map((entry) => entry.seq)).toEqual(
      Array.from({ length: 10000 }, (_, index) => index + 2),
    );
    expect(useAppStore.getState().commLog[0]).toBe(entries[2]);
    useAppStore.getState().clearCommLog();
    expect(useAppStore.getState().commLog).toEqual([]);
    expect(useAppStore.getState().messages).toBe(messages);
  });

  it("copy action is disabled when the comm log is empty", async () => {
    renderPanel();
    const item = await logMenuItem("Copy");
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });

  it("copy button copies formatted bytes through the host port", async () => {
    // 测试桩：仅提供 copyTextToClipboard 的 host，其余能力用断言转为接口类型。
    const copyTextToClipboard = vi
      .fn()
      .mockResolvedValue({ ok: true, value: undefined });
    useAppStore.setState({
      host: {
        capabilities: browserCapabilities,
        copyTextToClipboard,
        getCommProperties: () => null,
      } as unknown as AppHost,
      commLog: [commEntry()],
    });
    renderPanel();
    fireEvent.click(await logMenuItem("Copy"));
    await waitFor(() => {
      expect(copyTextToClipboard).toHaveBeenCalledTimes(1);
    });
    const calls = copyTextToClipboard.mock.calls;
    expect(calls).toHaveLength(1);
    const text = String(calls[0]?.[0] ?? "");
    expect(text).toContain("01 03 00 00 00 01 84 0A");
    expect(text).toContain("Request");
    // 复制成功反馈（antd message）。
    await waitFor(() => {
      expect(screen.getByText("Copied")).toBeTruthy();
    });
  });

  it("clipboard capability=false does not call the clipboard port", async () => {
    const copyTextToClipboard = vi.fn();
    useAppStore.setState({
      host: {
        capabilities: { ...browserCapabilities, clipboard: false },
        copyTextToClipboard,
        getCommProperties: () => null,
      } as unknown as AppHost,
      commLog: [commEntry()],
    });
    renderPanel();

    fireEvent.click(await logMenuItem("Copy"));

    await waitFor(() => {
      expect(
        screen.getByText("System clipboard is not available."),
      ).toBeTruthy();
    });
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  async function logMenuItem(name: string) {
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    return screen.findByRole("menuitem", { name: new RegExp(name, "i") });
  }

  it("clear action empties the comm log", () => {
    useAppStore.setState({ commLog: [commEntry()] });
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Clear/i }));
    expect(useAppStore.getState().commLog).toHaveLength(0);
  });

  it("export action is disabled when the comm log is empty", async () => {
    renderPanel();
    const exportItem = await logMenuItem("Export");
    expect(exportItem.getAttribute("aria-disabled")).toBe("true");
  });

  it("export asks for privacy confirmation and saves CSV through the host port", async () => {
    const saveTextFile = vi.fn().mockResolvedValue({
      ok: true,
      value: { saved: true, filePath: null },
    });
    useAppStore.setState({
      host: {
        saveTextFile,
        getCommProperties: () => null,
      } as unknown as AppHost,
      commLog: [commEntry({ bytesHex: "01 03 00 64 00 01 85 F2" })],
    });
    renderPanel();
    fireEvent.click(await logMenuItem("Export"));
    // 隐私确认对话框出现（PRD §15.3.6）。antd v6 确认框标题同时渲染
    // .ant-modal-title 与 .ant-modal-confirm-title 两个节点，用 getAllByText 断言。
    await waitFor(() => {
      expect(
        screen.getAllByText("Export communication log?").length,
      ).toBeGreaterThan(0);
    });
    // 确认导出（antd Modal OK 按钮）。
    fireEvent.click(
      document.querySelector(".ant-modal .ant-btn-primary") as HTMLElement,
    );
    await waitFor(() => {
      expect(saveTextFile).toHaveBeenCalledTimes(1);
    });
    const call = saveTextFile.mock.calls[0]?.[0] as {
      suggestedName: string;
      content: string;
      mimeType: string;
    };
    expect(call.mimeType).toBe("text/csv");
    expect(call.suggestedName).toMatch(/^comm-log-rtu-\d{8}-\d{6}\.csv$/);
    expect(call.content).toContain("seq,timestamp,direction,protocol");
    expect(call.content).toContain("01 03 00 64 00 01 85 F2");
    // 导出成功反馈。
    await waitFor(() => {
      expect(screen.getByText("Exported")).toBeTruthy();
    });
  });

  it("export reports a failure when the host port fails", async () => {
    const saveTextFile = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "SAVE_TEXT_FILE_FAILED", technicalMessage: "denied" },
    });
    useAppStore.setState({
      host: {
        saveTextFile,
        getCommProperties: () => null,
      } as unknown as AppHost,
      commLog: [commEntry()],
    });
    renderPanel();
    fireEvent.click(await logMenuItem("Export"));
    await waitFor(() => {
      expect(
        screen.getAllByText("Export communication log?").length,
      ).toBeGreaterThan(0);
    });
    fireEvent.click(
      document.querySelector(".ant-modal .ant-btn-primary") as HTMLElement,
    );
    await waitFor(() => {
      expect(screen.getByText("Export failed")).toBeTruthy();
    });
  });

  it("export reports a cancel when the user dismisses the save dialog", async () => {
    const saveTextFile = vi.fn().mockResolvedValue({
      ok: true,
      value: { saved: false, filePath: null },
    });
    useAppStore.setState({
      host: {
        saveTextFile,
        getCommProperties: () => null,
      } as unknown as AppHost,
      commLog: [commEntry()],
    });
    renderPanel();
    fireEvent.click(await logMenuItem("Export"));
    await waitFor(() => {
      expect(
        screen.getAllByText("Export communication log?").length,
      ).toBeGreaterThan(0);
    });
    fireEvent.click(
      document.querySelector(".ant-modal .ant-btn-primary") as HTMLElement,
    );
    await waitFor(() => {
      expect(screen.getByText("Export cancelled")).toBeTruthy();
    });
  });
});

describe("BottomPanel properties", () => {
  const fullProperties: CommProperties = {
    protocol: "rtu",
    portLabel: "COM3",
    unitId: null,
    baudRate: 19200,
    dataBits: 8,
    stopBits: 1,
    parity: "even",
    flowControl: "rts-cts",
    timeoutMs: 500,
    retryCount: 3,
    connectionState: "connected",
  };

  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: {
        getCommProperties: () => fullProperties,
      } as unknown as AppHost,
      workspace: {
        ...useAppStore.getState().workspace,
        panelLayout: {
          ...useAppStore.getState().workspace.panelLayout,
          activeBottomTab: "properties",
        },
      },
      connectionState: "connected",
      messages: [],
      commLog: [],
    });
  });

  it("includes all RTU properties in a single readable sentence", () => {
    const { container } = renderPanel();
    const summary = container.querySelector("p.comm-props");
    expect(summary?.textContent?.replaceAll("\u00a0", " ")).toBe(
      "COM3 / Online / RTU / 19200 baud / 8 data bits / even parity / 1 stop bit / RTS/CTS flow control / timeout 500 ms / retries 3",
    );
  });

  it.each([
    ["en-US", "192.168.1.10:502 / Online / TCP / Unit ID 1 / timeout 500 ms / retries 3"],
    ["zh-CN", "192.168.1.10:502 / 在线 / TCP / 单元 ID 1 / 超时 500 ms / 重试 3 次"],
  ] as const)("summarizes the TCP endpoint and its parameters in %s", (language, expected) => {
    initI18n(language);
    const { host } = makeHost();
    host.getCommProperties = () => ({
      ...fullProperties,
      protocol: "tcp",
      portLabel: "192.168.1.10:502",
      unitId: 1,
    });
    useAppStore.setState({ host });
    const { container } = renderPanel();
    expect(container.querySelector(".comm-props")?.textContent?.replaceAll("\u00a0", " ")).toBe(expected);
  });

  it.each([
    ["none", "无校验"],
    ["even", "偶校验"],
    ["odd", "奇校验"],
  ] as const)("localizes RTU parity %s in Chinese", (parity, label) => {
    initI18n("zh-CN");
    const { host } = makeHost();
    host.getCommProperties = () => ({ ...fullProperties, parity });
    useAppStore.setState({
      host,
    });
    const { container } = renderPanel();
    expect(container.querySelector(".comm-props")?.textContent).toContain(label);
  });
});
