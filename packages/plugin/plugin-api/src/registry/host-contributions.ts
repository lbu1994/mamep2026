import { DEFAULT_ADDRESS_LAYOUT, type RegisterSheet } from "@mamep2026/domain";
import { hostPluginSnapshotSchema, type HostPluginState } from "../runtime/host-plugin-state";
import { type Contribution, type ContributionPointId } from "../contributions/contributions";
import { PLUGIN_STORE_SCHEMA_VERSION, type PluginStoreSnapshot } from "../persistence/plugin-store";
import { RegistryState } from "./registry-state";

export abstract class HostContributions extends RegistryState {
  /** Never infer incompatibility from a missing runtime, failed registration or stale host snapshot. */
  configureStoredSheetCheck(
    check: (owner: string, generation: number, sheet: RegisterSheet) => Promise<boolean | null>,
  ): void {
    this.checkHostSheet = check;
  }

  checkLocalStoredSheet(
    owner: string,
    sheet: RegisterSheet,
    clone: (value: RegisterSheet) => RegisterSheet,
  ): boolean | null {
    const plugin = this.plugins.get(owner);
    if (
      sheet.type.split(":")[0] !== owner ||
      !plugin?.enabled ||
      plugin.lifecycleState !== "active"
    )
      return null;
    const check = plugin.runtime?.acceptsStoredSheet;
    if (!check) return true;
    try {
      const result = check(clone(sheet));
      return typeof result === "boolean" ? result : null;
    } catch {
      return null;
    }
  }

  private hostStoredSheetStatus(
    owner: string,
    state: HostPluginState,
    sheet: RegisterSheet,
  ): boolean | null {
    if (!state.checksStoredSheets) return true;
    const cached = this.checkedSheets.get(sheet);
    if (cached?.generation === state.generation) return cached.verdict;
    if (!this.checkHostSheet) return null;
    const entry: { generation: number; verdict: boolean | null } = {
      generation: state.generation,
      verdict: null,
    };
    this.checkedSheets.set(sheet, entry);
    const current = this.captureRegistration(owner);
    void this.checkHostSheet(owner, state.generation, sheet)
      .catch(() => null)
      .then((verdict) => {
        if (
          !current() ||
          this.getHostState(owner)?.generation !== state.generation ||
          this.checkedSheets.get(sheet) !== entry
        )
          return;
        entry.verdict = verdict;
        this.emit({ type: "host-state-changed" });
      });
    return null;
  }

  storedSheetStatus(
    sheet: RegisterSheet,
    cloneSheet: (sheet: RegisterSheet) => RegisterSheet,
  ): "available" | "unavailable" | "incompatible" {
    const separator = sheet.type.indexOf(":");
    if (separator < 0) return "available";
    const owner = sheet.type.slice(0, separator);
    const plugin = this.plugins.get(owner);
    if (!plugin?.enabled) return "unavailable";
    const hostOnly = !plugin.manifest.platform.web && this.requireHostContributions;
    if (!hostOnly && plugin.lifecycleState !== "active") return "unavailable";
    if (
      this.requireHostContributions &&
      (this.getHostError() || this.getHostState(owner)?.stage !== "active")
    )
      return "unavailable";
    const raw = plugin.manifest.contributes.tableTypes;
    if (raw === undefined) return "incompatible";
    if (!plugin.declared.validTables) return "unavailable";
    const declared = plugin.declared.tables.find((t) => t.id === sheet.type.slice(separator + 1));
    if (!declared) return "incompatible";
    const storedLayout = sheet.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
    const layout = declared.addressLayout ?? DEFAULT_ADDRESS_LAYOUT;
    if (storedLayout.bits !== layout.bits || storedLayout.stride !== layout.stride)
      return "unavailable";
    const available = this.getContributions<{ id: string }>("tableTypes").some(
      ({ pluginId, payload }) => pluginId === owner && payload.id === declared.id,
    );
    if (!available) return "unavailable";
    const hostState = hostOnly ? this.getHostState(owner) : undefined;
    const result = hostState
      ? this.hostStoredSheetStatus(owner, hostState, sheet)
      : this.checkLocalStoredSheet(owner, sheet, cloneSheet);
    return result === false ? "incompatible" : result === true ? "available" : "unavailable";
  }

  registeredContributions(pluginId: string) {
    const ids = this.plugins.get(pluginId)?.registeredIds;
    return {
      protocolIds: [...(ids?.protocols ?? [])],
      dataTypeIds: [...(ids?.dataTypes ?? [])],
      addressTransformIds: [...(ids?.transforms ?? [])],
    };
  }

  /** 聚合某贡献点的有效贡献（禁用/激活失败的插件贡献被过滤）。 */
  getContributions<TSchema>(pointId: ContributionPointId): Contribution<TSchema>[] {
    if (
      this.simulationOnly &&
      !["simulationGenerators", "addressTransforms", "dataTypes"].includes(
        pointId,
      )
    )
      return [];
    const contributions = this.contributionRegistry?.getContributions<TSchema>(pointId) ?? [];
    if (
      !this.requireHostContributions ||
      !["protocols", "tableTypes", "addressTransforms"].includes(pointId)
    ) {
      return contributions.filter(({ pluginId, payload }) => {
        if (typeof payload !== "object" || payload === null) return true;
        const ids = this.plugins.get(pluginId)?.registeredIds;
        if (pointId === "tableTypes")
          return "id" in payload && typeof payload.id === "string" && ids?.tables.has(payload.id);
        if (pointId === "protocols")
          return (
            "protocolId" in payload &&
            typeof payload.protocolId === "string" &&
            ids?.protocols.has(payload.protocolId)
          );
        if (pointId === "dataTypes" || pointId === "addressTransforms")
          return (
            "id" in payload &&
            typeof payload.id === "string" &&
            (pointId === "dataTypes" ? ids?.dataTypes : ids?.transforms)?.has(payload.id)
          );
        return true;
      });
    }
    return contributions.filter((contribution) => {
      if (this.pendingHostPlugins.has(contribution.pluginId)) return false;
      const state = this.getHostState(contribution.pluginId);
      if (this.getHostError() || state?.stage !== "active") return false;
      const payload: unknown = contribution.payload;
      const plugin = this.plugins.get(contribution.pluginId);
      if (
        pointId === "tableTypes" &&
        plugin?.runtime &&
        (!payload ||
          typeof payload !== "object" ||
          !("id" in payload) ||
          typeof payload.id !== "string" ||
          !plugin.registeredIds?.tables.has(payload.id))
      )
        return false;
      if (typeof payload !== "object" || payload === null) return false;
      if (pointId === "addressTransforms") {
        return (
          "id" in payload &&
          typeof payload.id === "string" &&
          state.contributions.addressTransformIds.includes(payload.id)
        );
      }
      return (
        "protocolId" in payload &&
        typeof payload.protocolId === "string" &&
        state.contributions.protocolIds.includes(payload.protocolId)
      );
    });
  }

  /** Use host results only for contributions consumed by the remote communication path. */
  configureHostContributions(required: boolean): void {
    this.requireHostContributions = required;
    this.emit({ type: "host-state-changed" });
  }

  /** Hide a changed plugin's remote contributions until its latest save completes. */
  markHostPluginPending(pluginId: string): void {
    if (this.hostSnapshot === null && !this.requireHostContributions) return;
    if (!this.plugins.has(pluginId)) {
      this.pendingHostPlugins.delete(pluginId);
      return;
    }
    if (this.pendingHostPlugins.has(pluginId)) return;
    this.pendingHostPlugins.add(pluginId);
    this.emit({ type: "host-state-changed" });
  }

  /** Release pending projections only after all queued saves and host synchronization finish. */
  completeHostPluginSync(): void {
    if (this.pendingHostPlugins.size === 0) return;
    this.pendingHostPlugins.clear();
    this.emit({ type: "host-state-changed" });
  }

  /** Validate snapshots and reject responses older than an already received event. */
  applyHostSnapshot(input: unknown): void {
    if (this.disposed) return;
    const parsed = hostPluginSnapshotSchema.safeParse(input);
    if (
      !parsed.success ||
      (this.hostSnapshot !== null && parsed.data.revision <= this.hostSnapshot.revision)
    )
      return;
    this.hostSnapshot = parsed.data;
    this.hostQueryError = null;
    this.emit({ type: "host-state-changed" });
  }

  /** Match the approved content so a replaced plugin cannot inherit an older result. */
  getHostState(pluginId: string): HostPluginState | undefined {
    const plugin = this.plugins.get(pluginId);
    const state = this.hostSnapshot?.plugins.find(
      (state) =>
        state.pluginId === pluginId &&
        state.contentDigest === (plugin?.approval?.contentDigest ?? null),
    );
    if (state === undefined || !this.pendingHostPlugins.has(pluginId)) return state;
    return {
      ...state,
      stage: "loading",
      contributions: {
        protocolIds: [],
        dataTypeIds: [],
        addressTransformIds: [],
      },
      errors: [],
    };
  }

  /**
   * 持久化快照：返回全部 installed 来源插件 + 启用状态 + 执行模式；
   * builtin 插件不入库（避免重启重复注册报 PLUGIN_ALREADY_REGISTERED）。
   * 插件一律由用户手动安装。
   */
  snapshot(): PluginStoreSnapshot {
    return {
      schemaVersion: PLUGIN_STORE_SCHEMA_VERSION,
      plugins: [...this.plugins.values()]
        .filter((p) => p.source === "installed")
        .map((p) => ({
          manifest: p.manifest,
          enabled: p.enabled,
          ...(p.integrity !== undefined ? { integrity: p.integrity } : {}),
          ...(p.approval !== undefined ? { approval: p.approval } : {}),
          ...(p.resources !== null ? { resources: p.resources } : {}),
          ...(p.executionMode !== undefined ? { executionMode: p.executionMode } : {}),
        })),
    };
  }
}
