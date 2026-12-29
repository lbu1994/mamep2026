import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createEmptyWorkspace, ok, type Workspace } from "@mamep2026/domain";
import { initI18n } from "../../../i18n";
import { useAppStore } from "../../../state/app-store";
import type { AppHost } from "../../../host/host";
import { PluginRegistry } from "@mamep2026/plugin-api/host";
import {
  createAddressTransformRegistry,
  createUnavailableSyncRegistries,
  ADDRESS_TRANSFORMS_SCHEMA,
  ContributionPointRegistry,
} from "@mamep2026/plugin-api/host";
import { computeNoColumnWidth } from "../columns/no-column-width";
import { RegisterTable } from "./RegisterTable";
import {
  sheetId,
  openRegisterMenu,
  openAddressAdjust,
  installResizeObserver,
} from "./RegisterTable.test-utils";

installResizeObserver();

describe("RegisterTable 工具栏地址 label（2026-08-25 TCP Unit ID 会话内动态修改）", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: createEmptyWorkspace(),
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  function makeHost(protocol: "rtu" | "tcp"): AppHost {
    return {
      getCommProperties: vi.fn(() => ({
        protocol,
        portLabel: protocol === "tcp" ? "192.168.1.10:502" : null,
        unitId: protocol === "tcp" ? 1 : null,
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "off",
        timeoutMs: 1000,
        retryCount: 1,
        connectionState: "connected",
      })),
    } as unknown as AppHost;
  }

  function smallWorkspace(): Workspace {
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) sheet.rows = sheet.rows.slice(0, 3);
    return workspace;
  }

  async function findAddressInput(name: "Unit ID" | "Slave Address") {
    // 表头先显示地址占位值，等懒加载的 Select 挂载后再检查可访问名称。
    await act(() => vi.dynamicImportSettled());
    return screen.findByRole<HTMLInputElement>("combobox", { name });
  }

  it("shows the TCP Unit ID label and accessible Select name", async () => {
    const workspace = smallWorkspace();
    useAppStore.setState({ host: makeHost("tcp"), workspace });
    render(<RegisterTable sheetId={sheetId()} />);
    await openRegisterMenu("Table");
    expect(screen.getByRole("menuitem", { name: /Address.*DEC/ })).toBeTruthy();
    expect(screen.getByText("Unit ID:")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Write Verification/ })).toBeTruthy();
    expect(await findAddressInput("Unit ID")).toBeTruthy();
    expect(screen.queryByLabelText("Slave Address")).toBeNull();
  });

  it("RTU 连接时表头选择器使用 Slave Address", async () => {
    const workspace = smallWorkspace();
    useAppStore.setState({ host: makeHost("rtu"), workspace });
    render(<RegisterTable sheetId={sheetId()} />);
    await openRegisterMenu("Table");
    expect(screen.getByRole("menuitem", { name: /Address.*DEC/ })).toBeTruthy();
    expect(screen.getByText("Slave Address:")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Write Verification/ })).toBeTruthy();
    expect(await findAddressInput("Slave Address")).toBe(screen.getByLabelText("Slave Address"));
    expect(screen.queryByLabelText("Unit ID")).toBeNull();
  });

  it("keeps offline search local and commits one selected address", async () => {
    const user = userEvent.setup();
    useAppStore.setState({
      workspace: smallWorkspace(),
      connectionState: "disconnected",
    });
    render(<RegisterTable sheetId={sheetId()} />);
    const input = await findAddressInput("Slave Address");
    const before = useAppStore.getState();
    const workspaceChanged = vi.fn();
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (state.workspace !== previous.workspace) workspaceChanged();
    });
    try {
      await user.type(input, "255");
      expect(input.value).toBe("255");
      expect(useAppStore.getState()).toBe(before);
      expect(workspaceChanged).not.toHaveBeenCalled();

      fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
      expect(useAppStore.getState().workspace.sheets[0]?.slaveAddress).toBe(255);
      expect(workspaceChanged).toHaveBeenCalledTimes(1);

      await user.type(input, "255");
      fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
      expect(workspaceChanged).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("discards an unmatched search without changing the saved address", async () => {
    const user = userEvent.setup();
    useAppStore.setState({ workspace: smallWorkspace() });
    render(<RegisterTable sheetId={sheetId()} />);
    const input = await findAddressInput("Slave Address");
    const before = useAppStore.getState();
    await user.type(input, "999");
    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    await user.tab();
    expect(useAppStore.getState()).toBe(before);
    expect(input.value).toBe("");
  });
});

describe("RegisterTable Table settings 键盘交互（2026-11-22）", () => {
  beforeEach(() => {
    initI18n();
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet !== undefined) sheet.rows = sheet.rows.slice(0, 3);
    useAppStore.setState({
      host: null,
      workspace,
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  it("键盘打开后聚焦面板，可用方向键遍历，Escape 关闭并恢复触发器焦点", async () => {
    // jsdom 没有布局；Ant Menu 通过 offsetParent 判断哪些菜单项可以获得焦点。
    const layout = vi
      .spyOn(HTMLElement.prototype, "offsetParent", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.closest(".register-command-menu") ? this.parentElement : null;
      });
    try {
      const user = userEvent.setup();
      render(<RegisterTable sheetId={sheetId()} />);
      const trigger = screen.getByRole("button", { name: "Table" });
      trigger.focus();

      await user.keyboard("{Enter}");
      const menu = await screen.findByRole("menu", { name: "Table" });
      await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      await user.keyboard("{ArrowDown}");
      await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitem"));
      await user.keyboard("{Escape}");

      await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
      await waitFor(() => expect(document.activeElement).toBe(trigger));
    } finally {
      layout.mockRestore();
    }
  });
});

describe("RegisterTable 工具栏写后回读配置（2026-08-26）", () => {
  beforeEach(() => {
    initI18n();
    const workspace = createEmptyWorkspace();
    for (const sheet of workspace.sheets) sheet.rows = sheet.rows.slice(0, 1);
    useAppStore.setState({
      host: null,
      workspace,
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  it("默认渲染 OFF（不回读）；切换「ON 200 ms」更新本表 writeVerify", async () => {
    const sid = sheetId();
    expect(useAppStore.getState().workspace.sheets[0]?.writeVerify).toEqual({
      mode: "off",
      delayMs: null,
    });
    render(<RegisterTable sheetId={sid} />);
    const user = userEvent.setup();
    await user.pointer({ target: screen.getByRole("button", { name: "Table" }), keys: "[TouchA]" });
    await screen.findByRole("menu", { name: "Table" });
    const verify = screen.getByRole("menuitem", { name: /Write Verification/ });
    expect(verify.textContent).toContain("OFF");
    await user.pointer({ target: verify, keys: "[TouchA]" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /ON 200 ms/ }));
    await waitFor(() => {
      expect(useAppStore.getState().workspace.sheets[0]?.writeVerify).toEqual({
        mode: "delayed",
        delayMs: 200,
      });
    });
  });

  it("写后回读配置随表隔离：切换 A 表不影响 B 表", async () => {
    useAppStore.getState().addSheet();
    const first = useAppStore.getState().workspace.sheets[0]?.sheetId;
    const second = useAppStore.getState().workspace.sheets[1]?.sheetId;
    if (first === undefined || second === undefined) {
      throw new Error("missing sheets");
    }
    useAppStore.getState().setSheetWriteVerify(first, {
      mode: "delayed",
      delayMs: 500,
    });
    render(<RegisterTable sheetId={first} />);
    const user = userEvent.setup();
    await user.pointer({ target: screen.getByRole("button", { name: "Table" }), keys: "[TouchA]" });
    await screen.findByRole("menu", { name: "Table" });
    const verify = screen.getByRole("menuitem", { name: /Write Verification/ });
    expect(verify.textContent).toContain("ON 500 ms");
    await user.pointer({ target: verify, keys: "[TouchA]" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /ON 200 ms/ }));
    await waitFor(() => {
      expect(
        useAppStore.getState().workspace.sheets.find((s) => s.sheetId === first)?.writeVerify,
      ).toEqual({ mode: "delayed", delayMs: 200 });
    });
    // 第二张表仍为默认 OFF。
    expect(
      useAppStore.getState().workspace.sheets.find((s) => s.sheetId === second)?.writeVerify,
    ).toEqual({ mode: "off", delayMs: null });
  });
});

describe("RegisterTable 工具栏表级 Address Adjust", () => {
  it("offers Electron TCP transforms and persists edited parameters per table", async () => {
    // This toolbar test needs one row; bulk row rendering is covered separately.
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
    const base = makeHostWithAdjust();
    base.pluginRegistry.register(
      {
        id: "tcp-offset",
        name: "TCP offset",
        version: "1.0.0",
        apiVersion: "0.0",
        description: "TCP mapping fixture",
        platform: { web: true, node: true },
        permissions: [],
        contributes: {
          addressTransforms: [
            {
              id: "offset",
              protocol: "tcp",
              defaultConfig: { enabled: false, parameters: { offset: 4 } },
            },
          ],
        },
      },
      {
        source: "installed",
        runtime: {
          activate(ctx) {
            ctx.registries.addressTransform.register({
              id: "offset",
              pluginId: ctx.pluginId,
              protocol: "tcp",
              apply: (address) => ok(address),
            });
          },
        },
      },
    );
    useAppStore.setState({
      host: {
        ...base,
        platform: "electron",
        getCommProperties: () => ({
          ...base.getCommProperties(),
          protocol: "tcp",
        }),
      },
    });
    const sid = sheetId();
    render(<RegisterTable sheetId={sid} />);
    await openAddressAdjust();
    fireEvent.mouseDown(
      await screen.findByRole("combobox", { name: "Address Adjust" }, { timeout: 5000 }),
    );
    await screen.findByRole("option", { name: "tcp-offset:offset" });
    const tcpOption = Array.from(document.querySelectorAll(".ant-select-item-option-content")).find(
      (element) => element.textContent === "tcp-offset:offset",
    );
    if (tcpOption === undefined) throw new Error("missing TCP transform option");
    fireEvent.click(tcpOption);
    const offsetInput = await screen.findByRole(
      "spinbutton",
      { name: "offset" },
      { timeout: 5000 },
    );
    expect((offsetInput as HTMLInputElement).value).toBe("4");
    fireEvent.change(offsetInput, {
      target: { value: "9" },
    });
    expect(
      useAppStore.getState().workspace.sheets.find((sheet) => sheet.sheetId === sid)
        ?.addressTransform,
    ).toEqual({
      transformId: "tcp-offset:offset",
      enabled: true,
      parameters: { offset: 9 },
    });
    expect(screen.queryByRole("radio", { name: "ON" })).toBeNull();
  });

  function makeHostWithAdjust(): AppHost {
    const contributionRegistry = new ContributionPointRegistry();
    contributionRegistry.registerPoint({
      id: "addressTransforms",
      schema: ADDRESS_TRANSFORMS_SCHEMA,
      perItem: true,
    });
    const registry = new PluginRegistry({
      contributionRegistry,
      syncRegistries: {
        ...createUnavailableSyncRegistries(),
        addressTransform: createAddressTransformRegistry(),
      },
    });
    registry.register(
      {
        id: "fixture-offset",
        name: "Offset fixture",
        version: "1.0.0",
        apiVersion: "0.0",
        description: "Table-level offset fixture.",
        platform: { web: true, node: true },
        permissions: [],
        contributes: {
          addressTransforms: [
            {
              id: "offset",
              protocol: "rtu",
              titleKey: "Offset fixture",
              defaultConfig: { enabled: false },
            },
          ],
        },
      },
      // 插件外部化：随应用分发插件以 installed 来源注册（可禁用/卸载）。
      {
        source: "installed",
        runtime: {
          activate(ctx) {
            ctx.registries.addressTransform.register({
              id: "offset",
              pluginId: ctx.pluginId,
              protocol: "rtu",
              apply: (address) => ok(address),
            });
          },
        },
      },
    );
    return {
      capabilities: {
        modbusRtu: true,
        modbusTcp: false,
        serialPorts: "browser-picker",
        filesystem: "limited",
        nodePlugins: false,
        webPlugins: true,
        logExport: "download",
        workspaceImport: "upload",
        workspaceExport: "download",
        pluginInstall: "upload",
        executablePlugins: false,
        hostPlugins: false,
        protocolExtensions: [],
        tableTypes: ["holding-register"],
      },
      pluginRegistry: registry,
      getCommProperties: () => ({
        protocol: "rtu",
        portLabel: null,
        unitId: null,
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "off",
        timeoutMs: 1000,
        retryCount: 1,
        connectionState: "connected",
      }),
    } as unknown as AppHost;
  }

  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: makeHostWithAdjust(),
      workspace: createEmptyWorkspace(),
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  it("默认 OFF；切到 ON 更新本表 addressTransform（注入 fixture-offset:offset）", async () => {
    const sid = sheetId();
    expect(useAppStore.getState().workspace.sheets[0]?.addressTransform).toBeNull();
    render(<RegisterTable sheetId={sid} />);
    await openAddressAdjust();
    // 设置面板 label 文本（i18n table.addressAdjust）+ 相邻 Segmented（.table-toolbar__adjust）。
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "Address Adjust" }));
    await screen.findByRole("option", { name: "Offset fixture" });
    const option = Array.from(document.querySelectorAll(".ant-select-item-option-content")).find(
      (item) => item.textContent === "Offset fixture",
    );
    if (!option) throw new Error("missing transform option");
    fireEvent.click(option);
    await waitFor(() => {
      expect(useAppStore.getState().workspace.sheets[0]?.addressTransform).toEqual({
        transformId: "fixture-offset:offset",
        enabled: true,
      });
    });
  });

  it("切回 OFF 关闭本表调整", async () => {
    const sid = sheetId();
    useAppStore.getState().setSheetAddressTransform(sid, {
      transformId: "fixture-offset:offset",
      enabled: true,
    });
    render(<RegisterTable sheetId={sid} />);
    await openAddressAdjust();
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "Address Adjust" }));
    await screen.findByRole("option", { name: "OFF" });
    const option = Array.from(document.querySelectorAll(".ant-select-item-option-content")).find(
      (item) => item.textContent === "OFF",
    );
    if (!option) throw new Error("missing transform option");
    fireEvent.click(option);
    await waitFor(() => {
      expect(useAppStore.getState().workspace.sheets[0]?.addressTransform).toBeNull();
    });
  });
});

describe("RegisterTable No 列宽度自适应（2026-08-27）", () => {
  beforeEach(() => {
    initI18n();
    useAppStore.setState({
      host: null,
      workspace: createEmptyWorkspace(),
      connectionState: "connected",
      rowResults: {},
      rowDirty: {},
      rowSuccess: {},
      cellValidationErrors: {},
    });
  });

  /** No 列宽（colgroup 内 col index 1 的 inline width；列序默认时 index 0=选择列、1=No）。 */
  function noColumnWidth(): number | null {
    const col = document.querySelectorAll("table colgroup col")[1];
    const match = col?.getAttribute("style")?.match(/width:\s*(\d+)px/);
    return match !== undefined && match !== null ? Number(match[1]) : null;
  }

  /** 构造 maxOrder=order 的工作区（首行 order 改为指定值，其余保持 1。n）。 */
  function workspaceWithMaxOrder(order: number): Workspace {
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("missing sheet");
    const rows = sheet.rows.map((row, index) => (index === 0 ? { ...row, order } : row));
    return { ...workspace, sheets: [{ ...sheet, rows }] };
  }

  it("sizes the row number column for five default rows", () => {
    render(<RegisterTable sheetId={sheetId()} />);
    expect(noColumnWidth()).toBe(computeNoColumnWidth(5));
  });

  it("范围行场景：No 单元格 = 行号 + antd 展开图标（加号）共存，td 带 nowrap 类", () => {
    // 构造范围行（registerCount=2）触发 antd 树形模式 → 首列注入展开图标
    // （「加号按钮」，折叠态即 +；无范围行的纯普通表不渲染该图标）。
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("missing sheet");
    const rows = sheet.rows.map((row, index) =>
      index === 0
        ? {
            ...row,
            registerCount: 2,
            registerValues: [{ value: 0 }, { value: 0 }],
          }
        : row,
    );
    useAppStore.setState({
      workspace: { ...workspace, sheets: [{ ...sheet, rows }] },
    });
    render(<RegisterTable sheetId={sheetId()} />);
    const firstRowTd = document.querySelector(".ant-table-tbody tr.ant-table-row td:nth-child(2)");
    expect(firstRowTd).toBeTruthy();
    // 行号（第一行 order=1）与 antd 树形展开图标（「加号按钮」）同格。
    expect(firstRowTd?.textContent?.trim()).toBe("1");
    expect(firstRowTd?.querySelector(".ant-table-row-expand-icon")).toBeTruthy();
    // nowrap 类（防换行），配合自适应宽度保证单行。
    expect(firstRowTd?.classList.contains("register-table__cell--no")).toBe(true);
  });

  it("行号位数增长到 3 位：No 列宽随 maxOrder 增大（rerender 响应）", () => {
    const { rerender } = render(<RegisterTable sheetId={sheetId()} />);
    expect(noColumnWidth()).toBe(computeNoColumnWidth(5));
    useAppStore.setState({ workspace: workspaceWithMaxOrder(1000) });
    rerender(<RegisterTable sheetId={sheetId()} />);
    expect(noColumnWidth()).toBe(computeNoColumnWidth(1000));
  });

  it("小表（maxOrder=3，1 位）：No 列宽回落到最小自适应值", () => {
    const workspace = createEmptyWorkspace();
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("missing sheet");
    useAppStore.setState({
      workspace: {
        ...workspace,
        sheets: [{ ...sheet, rows: sheet.rows.slice(0, 3) }],
      },
    });
    render(<RegisterTable sheetId={sheetId()} />);
    expect(noColumnWidth()).toBe(computeNoColumnWidth(3));
  });
});
