/**
 * 地址别名列（插件表类型）测试。
 * 使用中性示例别名（P<address>），不包含任何厂商协议或参数号规则。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import {
  createEmptyWorkspace,
  createMamepError,
  fail,
  ok,
  type DeviceDescription,
} from "@mamep2026/domain";
import { buildDeviceIndex } from "@mamep2026/register-table";
import { createCodecRegistry } from "@mamep2026/communication";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  PluginRegistry,
  createAddressAliasRegistry,
  createUnavailableSyncRegistries,
} from "@mamep2026/plugin-api/host";
import { initI18n } from "../../../i18n";
import { useAppStore } from "../../../state/app-store";
import type { AppHost } from "../../../host/host";
import { useDevices } from "../../devices/state";
import { writeRowById } from "../rows/row-io";
import { RegisterTable } from "./RegisterTable";

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const PROTOCOL = "demo-alias";
const TABLE_TYPE = `${PROTOCOL}:register`;
const ALIAS_ID = "alias";

function makeHost(
  options: { writeDisabled?: boolean; hiddenColumns?: string[] } = {},
): {
  host: AppHost;
  aliases: ReturnType<typeof createAddressAliasRegistry>;
} {
  const contributions = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS)
    contributions.registerPoint(point);
  const aliases = createAddressAliasRegistry();
  const codecs = createCodecRegistry();
  const registry = new PluginRegistry({
    contributionRegistry: contributions,
    syncRegistries: {
      ...createUnavailableSyncRegistries(),
      createCodecScope: (id) => codecs.createScope(id),
      addressAlias: aliases,
    },
  });
  expect(
    registry.register(
      {
        id: PROTOCOL,
        name: "Demo alias table",
        version: "1.0.0",
        apiVersion: "0.0",
        description: "Neutral address alias fixture.",
        platform: { web: true, node: true },
        permissions: [],
        contributes: {
          protocols: [{
            framing: "modbus-pdu",
            protocolId: PROTOCOL,
            titleKey: "Demo protocol",
          }],
          tableTypes: [{
            id: "register",
            protocolId: PROTOCOL,
            titleKey: "Demo alias table",
            definitionMode: "value",
            addressLayout: { bits: 16, stride: 1 },
            hiddenTypeOptions: ["string", "bool", "float", "unix-timestamp"],
            addressAlias: {
              id: ALIAS_ID,
              titleKey: "Alias",
              addressTitleKey: "Number",
            },
            ...(options.writeDisabled === true ? { writeDisabled: true } : {}),
            ...(options.hiddenColumns === undefined
              ? {}
              : { hiddenColumns: options.hiddenColumns }),
          }],
        },
      },
      {
        source: "installed",
        runtime: {
          activate(ctx) {
            expect(
              ctx.registries.protocol.registerPdu({
                transport: "modbus",
                protocolId: PROTOCOL,
                addressLayout: { bits: 16, stride: 1 },
                encodeRead: () => new Uint8Array([0x74]),
                encodeWrite: () => new Uint8Array([0x75]),
                decodeResponse: () => ok({ kind: "read", values: [0] }),
                responseLength: () => [{ size: 4 }],
              }).ok,
            ).toBe(true);
            expect(
              ctx.registries.addressAlias.register(ALIAS_ID, {
                format: (address) => ok(`P${address}`),
                parse: (text) => {
                  const match = /^P(\d+)$/.exec(text.trim());
                  return match
                    ? ok(Number(match[1]))
                    : fail(
                        createMamepError({
                          code: "ALIAS_INVALID",
                          category: "validation",
                          userMessageKey: "Alias value is invalid",
                          technicalMessage: text,
                        }),
                      );
                },
              }).ok,
            ).toBe(true);
          },
        },
      },
    ).ok,
  ).toBe(true);
  const host = {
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
      protocolExtensions: [`${PROTOCOL}:${PROTOCOL}`],
      tableTypes: ["holding-register", TABLE_TYPE],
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
  return { host, aliases };
}

function demoDevice(): DeviceDescription {
  return {
    schemaVersion: 0,
    publisher: "demo",
    id: "params",
    name: "Demo Parameters",
    version: "1.0.0",
    addressSpaces: {
      main: {
        tableTypes: [TABLE_TYPE],
        registers: [
          {
            id: "alpha",
            address: 1101,
            name: "Alpha Parameter",
            description: "Alpha description",
            dataType: "uint16",
            unit: "V",
            min: 0,
            max: 10,
            default: 5,
            aliases: ["A1-01"],
          },
          {
            id: "beta",
            address: 1102,
            name: "Beta Parameter",
            description: "Beta description",
            dataType: "uint16",
            scale: 0.1,
            unit: "s",
            min: 0,
            max: 100,
            default: 10,
            aliases: ["B2-02"],
          },
          {
            id: "gamma",
            address: 1200,
            name: "Gamma Parameter",
            dataType: "hex",
          },
        ],
      },
    },
  };
}

function demoIndex(mode: "value" | "identity" = "value") {
  return buildDeviceIndex(
    demoDevice(),
    "demo-device",
    {
      type: TABLE_TYPE,
      addressLayout:
        mode === "identity"
          ? { bits: 16, stride: 1, defaultDataType: "unsigned" }
          : { bits: 16, stride: 1 },
      definitionMode: mode,
    },
    "en-US",
  );
}

function setup(
  type: string,
  options: {
    writeDisabled?: boolean;
    hiddenColumns?: string[];
    index?: ReturnType<typeof demoIndex>;
  } = {},
) {
  const { host, aliases } = makeHost(options);
  const workspace = createEmptyWorkspace();
  const sheet = workspace.sheets[0];
  if (sheet === undefined) throw new Error("missing sheet");
  sheet.type = type;
  sheet.addressLayout = { bits: 16, stride: 1 };
  sheet.rows = sheet.rows.slice(0, 1);
  const row = sheet.rows[0];
  if (row === undefined) throw new Error("missing row");
  row.dataType = "unsigned";
  if (options.index) sheet.device = options.index.binding;
  initI18n();
  useAppStore.setState({
    host,
    workspace,
    addressAliasResolver: (id) => aliases.get(id) ?? null,
    connectionState: "connected",
    rowResults: {},
    rowDirty: {},
    rowSuccess: {},
    cellValidationErrors: {},
  });
  useDevices.setState({
    entries: [],
    indexes: options.index
      ? new Map([[sheet.sheetId, options.index]])
      : new Map(),
    error: undefined,
  });
  return { host, sheet, row, aliases };
}

function columnKeys(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("th[data-column-key]"),
  ).map((cell) => cell.dataset.columnKey ?? "");
}

describe("插件表地址别名列", () => {
  beforeEach(() => {
    initI18n();
  });
  afterEach(() => {
    useDevices.setState({ entries: [], indexes: new Map(), error: undefined });
  });

  it("does not change the existing holding-register column layout", () => {
    const workspace = createEmptyWorkspace();
    useAppStore.setState({ host: null, workspace });
    const sheet = workspace.sheets[0];
    if (sheet === undefined) throw new Error("missing sheet");
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      expect(columnKeys()).toEqual([
        "no",
        "name",
        "address",
        "wp",
        "read",
        "data",
        "write",
        "type",
        "comment",
      ]);
    } finally {
      view.unmount();
    }
  });

  it("shows the alias column only for the declared table type and syncs both directions", async () => {
    const { sheet, row } = setup(TABLE_TYPE);
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      expect(columnKeys()).toEqual([
        "no",
        "name",
        "addressAlias",
        "address",
        "wp",
        "read",
        "data",
        "write",
        "type",
        "comment",
      ]);
      expect(
        document.querySelector('th[data-column-key="addressAlias"]')
          ?.textContent,
      ).toContain("Alias");
      expect(
        document.querySelector('th[data-column-key="address"]')?.textContent,
      ).toContain("Number");

      // 参数 → 编号：提交 P1101 后地址为 1101，编号列显示 1101。
      const aliasCell = document.querySelector<HTMLElement>(
        '[data-column-key="addressAlias"] [role="button"]',
      );
      if (aliasCell === null) throw new Error("missing alias cell");
      fireEvent.click(aliasCell);
      const aliasInput = document.querySelector<HTMLInputElement>(
        '[data-register-cell="addressAlias"]',
      );
      if (aliasInput === null) throw new Error("missing alias input");
      fireEvent.change(aliasInput, { target: { value: "P1101" } });
      fireEvent.keyDown(aliasInput, { key: "Enter" });
      await waitFor(() => {
        expect(
          useAppStore.getState().workspace.sheets[0]?.rows[0]?.addressValue
            ?.value,
        ).toBe(1101);
        expect(
          useAppStore.getState().workspace.sheets[0]?.rows[0]?.addressDraft,
        ).toBe("1101");
      });

      // 编号 → 参数：直接提交地址 3101，参数列显示 P3101。
      useAppStore.getState().commitRowAddress(row.rowId, "3101");
      await waitFor(() => {
        expect(
          document.querySelector(
            '[data-column-key="addressAlias"] .register-table__editable-cell-value-wrap__text',
          )?.textContent,
        ).toBe("P3101");
      });

      // 非法别名：地址不变，错误就地显示。
      const aliasCellAgain = document.querySelector<HTMLElement>(
        '[data-column-key="addressAlias"] [role="button"]',
      );
      if (aliasCellAgain === null) throw new Error("missing alias cell");
      fireEvent.click(aliasCellAgain);
      const aliasInputAgain = document.querySelector<HTMLInputElement>(
        '[data-register-cell="addressAlias"]',
      );
      if (aliasInputAgain === null) throw new Error("missing alias input");
      fireEvent.change(aliasInputAgain, { target: { value: "bad" } });
      fireEvent.keyDown(aliasInputAgain, { key: "Enter" });
      await waitFor(() => {
        expect(
          useAppStore.getState().workspace.sheets[0]?.rows[0]?.addressValue
            ?.value,
        ).toBe(3101);
        const validCell = document.querySelector<HTMLElement>(
          '[data-register-cell="addressAlias"]',
        );
        expect(validCell?.className).toContain(
          "register-table__editable-cell-value-wrap--error",
        );
        expect(validCell?.textContent).toBe("bad");
      });
    } finally {
      view.unmount();
      useAppStore.setState({ host: null });
    }
  });

  it("插件表声明 writeDisabled 时不渲染写入列，读取仍可用", () => {
    const { sheet } = setup(TABLE_TYPE, { writeDisabled: true });
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      const keys = columnKeys();
      expect(keys).not.toContain("write");
      expect(keys).toContain("read");
      expect(keys).toContain("addressAlias");
    } finally {
      view.unmount();
      useAppStore.setState({ host: null });
    }
  });

  it("插件表声明 hiddenColumns 时不渲染对应列", () => {
    const { sheet } = setup(TABLE_TYPE, { hiddenColumns: ["type"] });
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      expect(columnKeys()).toEqual([
        "no",
        "name",
        "addressAlias",
        "address",
        "wp",
        "read",
        "data",
        "write",
        "comment",
      ]);
    } finally {
      view.unmount();
      useAppStore.setState({ host: null });
    }
  });

  it("writeRowById 对 writeDisabled 表记录错误且不发写请求", async () => {
    const { host, sheet, row } = setup(TABLE_TYPE, { writeDisabled: true });
    const recordManualResult = vi.fn();
    await writeRowById(host, sheet.sheetId, row.rowId, {
      updateRow: vi.fn(),
      recordManualResult,
      appendMessage: vi.fn(),
    });
    expect(recordManualResult).toHaveBeenCalledWith(
      row.rowId,
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({
          code: "TABLE_WRITE_DISABLED",
          userMessageKey: "table.writeDisabled",
        }),
      }),
      "write",
    );
    useAppStore.setState({ host: null });
  });

  it("参数列触发设备候选并在选中后绑定设备定义", async () => {
    const index = demoIndex("value");
    const { sheet } = setup(TABLE_TYPE, { index });
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      const aliasCell = document.querySelector<HTMLElement>(
        '[data-column-key="addressAlias"] [role="button"]',
      );
      if (aliasCell === null) throw new Error("missing alias cell");
      fireEvent.click(aliasCell);
      const input = document.querySelector<HTMLInputElement>(
        '[data-register-cell="addressAlias"]',
      );
      if (input === null) throw new Error("missing alias input");
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "P110" } });
      let options: Element[] = [];
      await waitFor(() => {
        options = Array.from(
          document.querySelectorAll(".device-candidates [role='option']"),
        );
        expect(options.length).toBeGreaterThanOrEqual(2);
      });
      const beta = options.find((option) =>
        option.textContent?.includes("P1102"),
      );
      expect(beta?.textContent).toContain("Beta Parameter");
      expect(beta?.textContent).toContain("unsigned-0.1");
      expect(beta?.textContent).toContain("Min: 0");
      if (beta === undefined) throw new Error("missing beta option");
      fireEvent.click(beta);
      await waitFor(() => {
        const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
        expect(row?.addressValue?.value).toBe(1102);
        expect(row?.name).toBe("Beta Parameter");
        expect(row?.dataType).toBe("unsigned-0.1");
        expect(row?.definition).toMatchObject({ id: "beta", unit: "s" });
      });
      await waitFor(() => {
        expect(
          document.querySelector(
            '[data-column-key="addressAlias"] .register-table__editable-cell-value-wrap__text',
          )?.textContent,
        ).toBe("P1102");
      });
    } finally {
      view.unmount();
      useAppStore.setState({ host: null });
    }
  });

  it("identity 模式的参数列候选只显示身份信息与表默认类型", async () => {
    const index = demoIndex("identity");
    const { sheet } = setup(TABLE_TYPE, { index });
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      const aliasCell = document.querySelector<HTMLElement>(
        '[data-column-key="addressAlias"] [role="button"]',
      );
      if (aliasCell === null) throw new Error("missing alias cell");
      fireEvent.click(aliasCell);
      const input = document.querySelector<HTMLInputElement>(
        '[data-register-cell="addressAlias"]',
      );
      if (input === null) throw new Error("missing alias input");
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "P1102" } });
      let beta: Element | undefined;
      await waitFor(() => {
        beta = Array.from(
          document.querySelectorAll(".device-candidates [role='option']"),
        ).find((option) => option.textContent?.includes("P1102"));
        expect(beta).toBeDefined();
      });
      expect(beta?.textContent).toBe("P1102 · Beta Parameter · unsigned");
      if (beta === undefined) throw new Error("missing beta option");
      fireEvent.click(beta);
      await waitFor(() => {
        const row = useAppStore.getState().workspace.sheets[0]?.rows[0];
        expect(row?.addressValue?.value).toBe(1102);
        expect(row?.name).toBe("Beta Parameter");
        expect(row?.dataType).toBe("unsigned");
        expect(row?.definition).toMatchObject({ id: "beta" });
        expect(row?.definition?.unit).toBeUndefined();
      });
    } finally {
      view.unmount();
      useAppStore.setState({ host: null });
    }
  });

  it("表格顶部搜索框可按参数号筛选行", async () => {
    const index = demoIndex("value");
    const { sheet } = setup(TABLE_TYPE, { index });
    useAppStore.getState().addRow(sheet.sheetId);
    const rows =
      useAppStore
        .getState()
        .workspace.sheets.find((item) => item.sheetId === sheet.sheetId)
        ?.rows ?? [];
    const first = rows[0];
    const second = rows[1];
    if (first === undefined || second === undefined)
      throw new Error("missing rows");
    useAppStore.getState().commitRowAddress(first.rowId, "1101");
    useAppStore.getState().commitRowAddress(second.rowId, "1102");
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      expect(document.body.textContent).toContain("Alpha Parameter");
      expect(document.body.textContent).toContain("Beta Parameter");
      const search = document.querySelector<HTMLInputElement>(
        'input[role="searchbox"]',
      );
      if (search === null) throw new Error("missing search box");
      fireEvent.change(search, { target: { value: "P1102" } });
      await waitFor(() => {
        expect(document.body.textContent).toContain("Beta Parameter");
        expect(document.body.textContent).not.toContain("Alpha Parameter");
      });
    } finally {
      view.unmount();
      useAppStore.setState({ host: null });
    }
  });

  it("范围行的参数列保持禁用且不出现候选", () => {
    const index = demoIndex("value");
    const { sheet, row } = setup(TABLE_TYPE, { index });
    row.registerCount = 2;
    const view = render(<RegisterTable sheetId={sheet.sheetId} />);
    try {
      expect(
        document.querySelector('[data-column-key="addressAlias"] [role="button"]'),
      ).toBeNull();
    } finally {
      view.unmount();
      useAppStore.setState({ host: null });
    }
  });
});
