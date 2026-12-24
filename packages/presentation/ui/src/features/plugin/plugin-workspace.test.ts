import { afterEach, expect, it } from "vitest";
import {
  createEmptyWorkspace,
  createRegisterSheet,
  newRowId,
  type RegisterSheet,
  type RegisterAddressLayout,
} from "@mamep2026/domain";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  createUnavailableSyncRegistries,
  createDataTypeRegistry,
  PluginRegistry,
} from "@mamep2026/plugin-api/host";
import { rowDataTypeError } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
import { initI18n } from "../../i18n";
import { makeHost } from "../../test/make-app-host";

const initial = useAppStore.getState();
afterEach(() => useAppStore.setState(initial, true));

it("retains hidden rows across reload and preserves incompatible tables without conversion", async () => {
  initI18n();
  const points = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS) points.registerPoint(point);
  const registry = new PluginRegistry({
    contributionRegistry: points,
    syncRegistries: {
      ...createUnavailableSyncRegistries(),
      dataType: createDataTypeRegistry(),
      createCodecScope: () => ({
        register: () => ({ ok: true, value: undefined }),
        list: () => [],
        dispose() {},
      }),
    },
  });
  const owned = createRegisterSheet("Saved data", 2, "neutral-owner:words");
  const other = createRegisterSheet("Other owner", 3, "other-owner:words");
  const workspace = createEmptyWorkspace();
  workspace.sheets.push(owned, other);
  const host = {
    ...makeHost().host,
    appVersion: "0.5.0",
    pluginRegistry: registry,
  };
  useAppStore.setState({ host, loaded: true, pluginsReady: true });
  const reconcile = () => useAppStore.getState().reconcilePluginSheets();
  const off = registry.subscribe(reconcile);
  const saved = () => useAppStore.getState().workspace;
  const hidden = () =>
    useAppStore.getState().unavailablePluginSheetIds.has(owned.sheetId);
  const install = (
    acceptsStoredSheet?: (sheet: Readonly<RegisterSheet>) => boolean,
    type = "words",
    layout?: RegisterAddressLayout,
  ) =>
    registry.register(
      {
        id: "neutral-owner",
        name: "Fixture",
        version: "1.0.0",
        apiVersion: "0.0",
        description: "",
        platform: { web: true, node: false },
        contributes: {
          protocols: [
            {
              protocolId: "separate-protocol",
              framing: "custom-frame",
              titleKey: "protocol",
            },
          ],
          tableTypes: [
            {
              id: type,
              protocolId: "separate-protocol",
              titleKey: "Table",
              definitionMode: "value",
              ...(layout && {
                addressLayout: {
                  ...layout,
                  scalarTypes: layout.scalarTypes?.map((o) => ({
                    ...o,
                    type: o.type.split(":")[1] ?? o.type,
                  })),
                },
              }),
            },
          ],
        },
      },
      {
        runtime: {
          ...(acceptsStoredSheet ? { acceptsStoredSheet } : {}),
          activate(ctx) {
            for (const scalar of layout?.scalarTypes ?? []) {
              const id = scalar.type.split(":")[1];
              if (!id) throw new Error("Missing test scalar ID");
              ctx.registries.dataType.register(id, {
                unitCount: 1,
                parse: () => ({ ok: true, value: { units: [0] } }),
                format: () => "",
              });
            }
            ctx.registries.protocol.registerFrame({
              transport: "rtu",
              protocolId: "separate-protocol",
              ...(layout && {
                addressLayout: {
                  ...layout,
                  scalarTypes: layout.scalarTypes?.map((o) => ({
                    ...o,
                    type: o.type.split(":")[1] ?? o.type,
                  })),
                },
              }),
              encodeRead: () => new Uint8Array(),
              encodeWrite: () => new Uint8Array(),
              decodeResponse: () => ({ ok: true, value: { kind: "write" } }),
              expectedLength: () => ({ normal: 1, exception: 1 }),
              parserFactory: () => ({ push: () => ({ done: false }) }),
            });
          },
        },
      },
    );
  try {
    useAppStore.getState().setWorkspace(workspace);
    expect(hidden()).toBe(true);
    expect(saved().sheets).toContain(owned);
    expect(install().ok).toBe(true);
    expect(hidden()).toBe(false);
    await registry.setEnabled("neutral-owner", false);
    expect(hidden()).toBe(true);
    await registry.setEnabled("neutral-owner", true);
    expect(hidden()).toBe(false);
    expect(saved().sheets).toContain(owned);
    registry.unregister("neutral-owner");
    useAppStore.getState().setWorkspace(saved());
    expect(
      saved().sheets.find((sheet) => sheet.sheetId === owned.sheetId),
    ).toEqual(owned);
    install(() => {
      throw new Error("inconclusive");
    });
    expect(saved().sheets).toContain(owned);
    registry.unregister("neutral-owner");
    install(() => false);
    expect(saved().sheets).toContain(owned);
    expect(hidden()).toBe(true);
    expect(saved().sheets).toContain(other);
    registry.unregister("neutral-owner");
    useAppStore.getState().setWorkspace(workspace);
    install(undefined, "replacement");
    expect(saved().sheets).toContain(owned);
    expect(hidden()).toBe(true);
    useAppStore.setState({ host: { ...host, appVersion: "1.0.0" } });
    useAppStore.getState().setWorkspace(workspace);
    expect(saved().sheets).toContain(owned);
    expect(hidden()).toBe(true);

    registry.unregister("neutral-owner");
    const oldLayout = { bits: 32, stride: 2 } as const;
    const legacy = { ...owned, addressLayout: oldLayout };
    const old = legacy.rows[0];
    if (!old) throw new Error("Missing saved row");
    legacy.rows = [
      {
        ...old,
        name: "Saved",
        addressDraft: "00000000-00000002",
        addressValue: { value: 0 },
        cellText: "1234 ABCD",
        registerCount: 2,
      },
    ];
    useAppStore.getState().setWorkspace({ ...workspace, sheets: [legacy] });
    const layout = {
      ...oldLayout,
      scalarTypes: [{ type: "neutral-owner:hex16", label: "Word" }],
    };
    expect(install(undefined, "words", layout).ok).toBe(true);
    const upgraded = saved().sheets[0];
    const retained = upgraded?.rows[0];
    if (!upgraded || !retained) throw new Error("Lost saved row");
    expect(retained).toEqual(legacy.rows[0]);
    expect(upgraded.registerRadix).toBe("hex");
    expect(
      rowDataTypeError(
        upgraded.type,
        retained,
        undefined,
        upgraded.addressLayout,
      )?.code,
    ).toBe("ROW_REPAIR_REQUIRED");
    useAppStore
      .getState()
      .setRowDataType(retained.rowId, "neutral-owner:hex16");
    expect(saved().sheets[0]?.rows[0]).toMatchObject({
      addressDraft: retained.addressDraft,
      addressValue: null,
      cellText: "1234 ABCD",
    });
    expect(
      useAppStore.getState().commitRowAddress(retained.rowId, "00000003"),
    ).toMatchObject({
      // 插件标量类型不按类型宽度对齐地址：00000003 保持原样。
      ok: true,
      value: {
        name: "Saved",
        addressDraft: "00000003",
        registerCount: 1,
        cellText: "1234 ABCD",
      },
    });

    const blank = owned.rows[1];
    if (!blank) throw new Error("Missing spare row");
    registry.unregister("neutral-owner");
    useAppStore.getState().setWorkspace({
      ...workspace,
      sheets: [
        {
          ...upgraded,
          rows: [
            retained,
            { ...blank, dataType: "neutral-owner:hex16" },
            {
              ...blank,
              rowId: newRowId(),
              dataType: "neutral-owner:hex16",
              updatedAt: blank.createdAt + 1,
            },
          ],
        },
      ],
    });
    const newLayout = {
      ...layout,
      scalarTypes: [
        { type: "neutral-owner:int8", label: "Byte" },
        ...layout.scalarTypes,
      ],
    };
    expect(install(undefined, "words", newLayout).ok).toBe(true);
    expect(saved().sheets[0]?.rows.map((r) => r.dataType)).toEqual([
      retained.dataType,
      "neutral-owner:int8",
      "neutral-owner:hex16",
    ]);
    registry.unregister("neutral-owner");
    const previous = saved().sheets[0]?.rows;
    const renamed = {
      ...oldLayout,
      scalarTypes: [
        { type: "neutral-owner:replacement", label: "Replacement" },
      ],
    };
    expect(install(undefined, "words", renamed).ok).toBe(true);
    expect(saved().sheets[0]?.rows).toEqual(previous);
  } finally {
    off();
    await registry.dispose();
  }
});
