import { afterEach, expect, it } from "vitest";
import {
  createEmptyWorkspace,
  createRegisterSheet,
  type RegisterSheet,
} from "@mamep2026/domain";
import {
  BUILTIN_CONTRIBUTION_POINTS,
  ContributionPointRegistry,
  createUnavailableSyncRegistries,
  PluginRegistry,
} from "@mamep2026/plugin-api";
import { useAppStore } from "./app-store";
import { initI18n } from "./i18n";
import { makeHost } from "./test/make-app-host";

const initial = useAppStore.getState();
afterEach(() => useAppStore.setState(initial, true));

it("retains hidden rows across reload and removes only an active owner's confirmed incompatible table", async () => {
  initI18n();
  const points = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS) points.registerPoint(point);
  const registry = new PluginRegistry({
    contributionRegistry: points,
    syncRegistries: {
      ...createUnavailableSyncRegistries(),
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
          tableType: {
            id: type,
            protocolId: "separate-protocol",
            titleKey: "Table",
          },
        },
      },
      {
        runtime: {
          ...(acceptsStoredSheet ? { acceptsStoredSheet } : {}),
          activate(ctx) {
            ctx.registries.codec.register({
              protocolId: "separate-protocol",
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
    expect(saved().sheets).not.toContain(owned);
    expect(saved().sheets).toContain(other);
    registry.unregister("neutral-owner");
    useAppStore.getState().setWorkspace(workspace);
    install(undefined, "replacement");
    expect(saved().sheets).not.toContain(owned);
    useAppStore.setState({ host: { ...host, appVersion: "1.0.0" } });
    useAppStore.getState().setWorkspace(workspace);
    expect(saved().sheets).toContain(owned);
    expect(hidden()).toBe(true);
  } finally {
    off();
    await registry.dispose();
  }
});
