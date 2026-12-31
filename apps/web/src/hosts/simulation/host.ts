import {
  browserCapabilities,
  createDefaultRtuProfile,
  ok,
  fail,
  createMamepError,
  type Workspace,
  type RtuConnectionProfile,
} from "@mamep2026/domain";
import {
  applyAddressTransform,
  resolveSheetAddressTransform,
} from "@mamep2026/register-table";
import { useAppStore } from "@mamep2026/ui/runtime";
import {
  createIdbKeyValueStore,
  IndexedDBWorkspaceRepository,
  type KeyValueStore,
} from "@mamep2026/platform-web";
import {
  parsePluginStoreData,
  type StoredPlugin,
} from "@mamep2026/plugin-api/host";
import {
  VirtualDevice,
  SimulationTransport,
  initialDevice,
  exampleWorkspace,
  activateExampleSignals,
  type SimulationControls,
  type DeviceData,
} from "@mamep2026/simulation";
import type { PlatformHostFactory } from "../../platform/host-assembly";
import { detectAppPlatform } from "../../platform/platform-detect";
import { BrowserAppHost, type AppHostOptions } from "../browser/AppHost";
import { IndexedDBPluginStore } from "../../plugins/indexeddb-plugin-store";
import {
  claimWindow,
  DeviceStore,
  readDevice,
  readAppearance,
} from "./storage";
import { desktopStorage, native, simulationStore } from "./channel";

let pluginReader: IndexedDBPluginStore | undefined;
async function installed() {
  if (!desktopStorage()) {
    pluginReader ??= new IndexedDBPluginStore(
      createIdbKeyValueStore(),
      __APP_VERSION__,
    );
    return pluginReader.load(true);
  }
  const response = await native("plugins");
  if (
    !response ||
    typeof response !== "object" ||
    !("ok" in response) ||
    response.ok !== true ||
    !("value" in response)
  )
    throw Error("Plugin store unavailable");
  return parsePluginStoreData(response.value);
}
class SimulationHost extends BrowserAppHost {
  readonly runtimeMode = "simulation" as const;
  private readonly storage: KeyValueStore;
  private readonly devices: DeviceStore;
  private readonly originals = new Map<string, StoredPlugin>();
  private transport: SimulationTransport;
  private refreshing: Promise<void> | undefined;
  private refreshAgain = false;
  private readonly preferences: Workspace["preferences"];
  constructor(
    options: AppHostOptions,
    storage: KeyValueStore,
    data: DeviceData,
    preferences: Workspace["preferences"],
  ) {
    super(options);
    this.storage = storage;
    this.preferences = preferences;
    this.devices = new DeviceStore(storage);
    this.transport = this.makeTransport(data);
  }
  private makeTransport(data: DeviceData) {
    const device = new VirtualDevice(data, (source, request) => {
      const [owner, id] = source.split(":");
      if (!owner || !id) throw Error("Invalid generator");
      return this.pluginRegistry.generateSimulationData(owner, id, request);
    });
    const transport = new SimulationTransport(
      device,
      () => {
        void this.devices.save(device).catch((e) => this.report(e));
      },
      this.clock,
    );
    transport.onGenerationFailure = (error) =>
      this.pushMessage("error", "simulation.unavailable", String(error));
    return transport;
  }
  private report(e: unknown) {
    this.pushMessage("error", "errors.persistenceError", String(e), {
      detail: String(e),
    });
  }
  private readonly ruleListeners = new Set<() => void>();
  readonly simulation: SimulationControls = {
    isReadOnly: (slave, address, count, config) => {
      const transform = resolveSheetAddressTransform(
        config,
        this.resolveAddressTransform ?? undefined,
      );
      if (config?.enabled && !transform) return false;
      const start = applyAddressTransform(
        address,
        transform,
        config?.parameters,
      );
      return (
        start.ok && this.transport.device.isReadOnly(slave, start.value, count)
      );
    },
    subscribeRules: (listener) => {
      this.ruleListeners.add(listener);
      return () => this.ruleListeners.delete(listener);
    },
    settings: () => structuredClone(this.transport.device.settings),
    configure: async (config, restore) => {
      this.transport.invalidate();
      this.transport.device.configure(config, restore);
      this.ruleListeners.forEach((listener) => listener());
      await this.devices.save(this.transport.device);
    },
    reset: async () => {
      await this.replaceDevice(initialDevice());
    },
  };
  private async replaceDevice(data: DeviceData) {
    const next = this.makeTransport(data);
    await this.disconnect();
    try {
      await this.devices.save(next.device);
    } catch (error) {
      await this.connect(createDefaultRtuProfile());
      throw error;
    }
    this.transport = next;
    this.ruleListeners.forEach((listener) => listener());
    const connected = await this.connect(createDefaultRtuProfile());
    if (!connected.ok) throw Error(connected.error.code);
  }
  override supportsWebSerial() {
    return false;
  }
  override connect(profile: RtuConnectionProfile) {
    this.transport.timeoutMs = profile.requestTimeoutMs;
    return this.rtu.connect({
      profile,
      transport: this.transport,
      slaveAddress: this.currentSlaveAddress,
      portLabel: "Simulation",
      ...(this.codecRegistry ? { codecRegistry: this.codecRegistry } : {}),
    });
  }
  private bindSignals(workspace: Workspace, fresh: boolean) {
    const device = this.transport.device;
    const revision = device.revision;
    activateExampleSignals(workspace, device, fresh);
    if (device.revision !== revision) {
      this.ruleListeners.forEach((listener) => listener());
      void this.devices.save(device).catch((error) => this.report(error));
    }
  }
  override createFreshWorkspace() {
    const workspace = exampleWorkspace(this.preferences);
    this.bindSignals(workspace, true);
    return workspace;
  }
  override async loadWorkspace() {
    const workspace = await super.loadWorkspace();
    if (!workspace.ok || this.getWorkspaceRecoveryInfo()?.pending)
      return workspace;
    if ((await this.storage.get("workspace")) === undefined)
      return ok(this.createFreshWorkspace());
    this.bindSignals(workspace.value, false);
    return workspace;
  }
  override async flush() {
    const result = await super.flush();
    if (!result.ok) return result;
    try {
      await this.devices.save(this.transport.device);
      return result;
    } catch (e) {
      this.report(e);
      return fail(
        createMamepError({
          code: "SIMULATION_SAVE",
          category: "persistence",
          userMessageKey: "errors.persistenceError",
          technicalMessage: String(e),
        }),
      );
    }
  }
  override async startPlugins() {
    await this.refresh();
  }
  private async restorePlugins() {
    const result = await installed();
    if (!result.ok) throw Error(result.error.code);
    if (this.hostDisposed || !this.capabilities.executablePlugins) return;
    const records = result.value.plugins.filter(
      (p) =>
        p.enabled &&
        p.manifest.platform.web &&
        ["simulationGenerators", "dataTypes", "addressTransforms"].some(
          (key) => p.manifest.contributes[key],
        ),
    );
    const next = new Map(records.map((record) => [record.manifest.id, record]));
    for (const [id, previous] of this.originals) {
      if (JSON.stringify(previous) === JSON.stringify(next.get(id))) continue;
      this.transport.invalidate();
      this.pluginRegistry.unregister(id);
      this.originals.delete(id);
    }
    for (const [id, record] of next) {
      if (this.hostDisposed) return;
      if (this.originals.has(id)) continue;
      if (await this.registerStoredPlugin(record))
        this.originals.set(id, record);
    }
  }
  private refresh() {
    this.refreshAgain = true;
    this.refreshing ??= (async () => {
      try {
        while (this.refreshAgain && !this.hostDisposed) {
          this.refreshAgain = false;
          await this.restorePlugins();
        }
      } catch (e) {
        this.transport.invalidate();
        for (const id of this.originals.keys())
          this.pluginRegistry.unregister(id);
        this.originals.clear();
        this.pushMessage("error", "errors.pluginStoreError", String(e), {
          detail: String(e),
        });
      } finally {
        this.refreshing = undefined;
      }
    })();
    return this.refreshing;
  }
  watch(signal: AbortSignal) {
    const update = () => {
      if (useAppStore.getState().pluginsReady) void this.refresh();
    };
    window.addEventListener("focus", update, { signal });
    window.addEventListener(
      "message",
      (e) => {
        if (
          e.data?.channel === "simulation" &&
          e.data?.version === 1 &&
          e.data?.type === "changed"
        )
          update();
      },
      { signal },
    );
    const unwatch = window.mamepSimulation?.watch?.(update);
    if (unwatch) signal.addEventListener("abort", unwatch, { once: true });
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("mamep-simulation-v1");
      channel.onmessage = (e) => {
        if (e.data === "changed.v1") update();
      };
      signal.addEventListener("abort", () => channel.close(), { once: true });
    }
  }
}

export const createSimulationHost: PlatformHostFactory = async ({
  context,
  bridge,
  signal,
}) => {
  await claimWindow(signal);
  if (signal.aborted) throw Error("Cancelled");
  const storage = simulationStore();
  const platform = window.mamepSimulation?.request
    ? "electron"
    : desktopStorage()
      ? "vscode"
      : detectAppPlatform({ bridge, globalObject: globalThis });
  const preferences =
    readAppearance(await storage.get("appearance")) ??
    useAppStore.getState().workspace.preferences;
  window.opener = null;
  document.title =
    preferences.language === "zh-CN"
      ? "Mamep2026 · 仿真模式"
      : "Mamep2026 · Simulation";
  const mobile = platform === "android";
  // Keep the platform-web probe out of this chunk. Its barrel also imports the base host dependencies.
  const executablePlugins = mobile
    ? await (
        await import("@mamep2026/platform-web")
      ).probePluginExecutionSupport()
    : true;
  const host = new SimulationHost(
    {
      platform: null,
      platformName: platform,
      simulationOnly: true,
      mockTransport: false,
      capabilities: {
        ...browserCapabilities,
        serialPorts: "unsupported",
        pluginInstall: "unsupported",
        executablePlugins,
        ...(mobile
          ? {
              logExport: "unsupported",
              workspaceImport: "unsupported",
              workspaceExport: "unsupported",
            }
          : {}),
      },
      repository: new IndexedDBWorkspaceRepository(
        storage,
        __APP_VERSION__,
        preferences.language,
      ),
      codecRegistry: context.codecRegistry,
      pluginSession: () => null,
      syncRegistries: context.syncRegistries,
      resolveAddressTransform: context.resolveAddressTransform,
      getDataTypeResolver: () => context.dataTypeResolver,
    },
    storage,
    await readDevice(storage),
    preferences,
  );
  host.watch(signal);
  return host;
};
