import { describe, expect, it, vi } from "vitest";
import { createRegisterSheet } from "@mamep2026/domain";
import { PluginRegistry } from "../registry/registry";
import { ContributionPointRegistry } from "../contributions/contributions";
import { BUILTIN_CONTRIBUTION_POINTS } from "../contributions/builtin-contribution-points";
import {
  hostPluginSnapshotSchema,
  type HostPluginSnapshot,
} from "./host-plugin-state";

function setup(web = true) {
  const contributions = new ContributionPointRegistry();
  for (const point of BUILTIN_CONTRIBUTION_POINTS)
    contributions.registerPoint(point);
  const registry = new PluginRegistry({ contributionRegistry: contributions });
  registry.register(
    {
      id: "vendor",
      name: "Vendor",
      version: "1.0.0",
      apiVersion: "0.0",
      description: "State fixture",
      platform: { web, node: true },
      permissions: [],
      contributes: {
        protocols: [
          {
            framing: "custom-frame",
            protocolId: "vendor-codec",
            titleKey: "Vendor",
          },
        ],
        tableTypes: [
          {
            id: "registers",
            protocolId: "vendor-codec",
            titleKey: "Vendor",
            definitionMode: "value",
          },
        ],
        addressTransforms: [{ id: "vendor-address", protocol: "rtu" }],
        dataTypes: [{ id: "local-type", titleKey: "Local" }],
        panels: [{ id: "info", title: { "en-US": "Info" }, entry: "info.js" }],
      },
    },
    { source: "installed" },
  );
  const snapshot: HostPluginSnapshot = {
    schemaVersion: 0,
    revision: 1,
    error: null,
    plugins: [
      {
        pluginId: "vendor",
        generation: 1,
        contentDigest: null,
        stage: "active",
        contributions: {
          protocolIds: ["vendor:vendor-codec"],
          dataTypeIds: [],
          addressTransformIds: ["vendor:vendor-address"],
        },
        errors: [],
      },
    ],
  };
  return { registry, snapshot };
}

describe("host contribution results", () => {
  it("waits for the active Node owner to decide and ignores a superseded verdict", async () => {
    const { registry, snapshot } = setup(false);
    registry.configureHostContributions(true);
    const publish = (generation: number) =>
      registry.applyHostSnapshot({
        ...snapshot,
        revision: generation,
        plugins: snapshot.plugins.map((plugin) => ({
          ...plugin,
          generation,
          checksStoredSheets: true,
        })),
      });
    const sheet = createRegisterSheet("Saved", 0, "vendor:registers");
    const checks: Array<(value: boolean | null) => void> = [];
    const check = vi.fn(
      () => new Promise<boolean | null>((resolve) => checks.push(resolve)),
    );
    registry.configureStoredSheetCheck(check);
    const status = () => registry.storedSheetStatus(sheet, structuredClone);
    publish(1);
    expect(status()).toBe("unavailable");
    publish(2);
    expect(status()).toBe("unavailable");
    expect(check).toHaveBeenCalledTimes(2);
    checks[0]?.(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(status()).toBe("unavailable");
    checks[1]?.(true);
    await vi.waitFor(() => expect(status()).toBe("available"));
    publish(3);
    expect(status()).toBe("unavailable");
    checks[2]?.(false);
    await vi.waitFor(() => expect(status()).toBe("incompatible"));
    await registry.dispose();
  });

  it("keeps changed content unavailable while its save is still synchronizing", () => {
    const { registry, snapshot } = setup();
    registry.configureHostContributions(true);
    registry.applyHostSnapshot(snapshot);
    registry.markHostPluginPending("vendor");
    registry.applyHostSnapshot({ ...snapshot, revision: 2 });
    expect(registry.getHostState("vendor")?.stage).toBe("loading");
    expect(registry.getContributions("protocols")).toEqual([]);
    registry.completeHostPluginSync();
    expect(registry.getContributions("protocols")).toHaveLength(1);
  });
  it("filters remote protocols, tables and transforms while retaining renderer contributions", () => {
    const { registry, snapshot } = setup();
    registry.configureHostContributions(true);
    expect(registry.getContributions("protocols")).toEqual([]);
    registry.applyHostSnapshot(snapshot);
    for (const point of [
      "protocols",
      "tableTypes",
      "addressTransforms",
      "panels",
    ])
      expect(registry.getContributions(point)).toHaveLength(1);
    registry.applyHostSnapshot({
      ...snapshot,
      revision: 2,
      plugins: snapshot.plugins.map((plugin) => ({
        ...plugin,
        stage: "failed",
      })),
    });
    for (const point of ["protocols", "tableTypes", "addressTransforms"])
      expect(registry.getContributions(point)).toEqual([]);
    expect(registry.getContributions("panels")).toHaveLength(1);
    expect(registry.getContributions("dataTypes")).toEqual([]);
    registry.configureHostContributions(false);
    expect(registry.getContributions("protocols")).toEqual([]);
  });

  it("rejects late, malformed and mismatched content results and clears removed states", () => {
    const { registry, snapshot } = setup();
    registry.configureHostContributions(true);
    registry.applyHostSnapshot({
      ...snapshot,
      revision: 3,
      plugins: snapshot.plugins.map((plugin) => ({
        ...plugin,
        stage: "failed",
      })),
    });
    registry.applyHostSnapshot(snapshot);
    registry.applyHostSnapshot({
      ...snapshot,
      revision: 10,
      schemaVersion: 99,
    });
    expect(registry.getHostState("vendor")?.stage).toBe("failed");
    registry.applyHostSnapshot({
      ...snapshot,
      revision: 4,
      plugins: snapshot.plugins.map((plugin) => ({
        ...plugin,
        contentDigest: "other-content",
      })),
    });
    expect(registry.getContributions("protocols")).toEqual([]);
    registry.applyHostSnapshot({ ...snapshot, revision: 5 });
    expect(registry.getContributions("protocols")).toHaveLength(1);
    registry.applyHostSnapshot({ ...snapshot, revision: 6, plugins: [] });
    expect(registry.getHostState("vendor")).toBeUndefined();
    expect(registry.getContributions("protocols")).toEqual([]);
  });

  it("requires a registered codec even when activation succeeded and blocks store failures", () => {
    const { registry, snapshot } = setup();
    registry.configureHostContributions(true);
    registry.applyHostSnapshot({
      ...snapshot,
      plugins: snapshot.plugins.map((plugin) => ({
        ...plugin,
        contributions: { ...plugin.contributions, protocolIds: [] },
      })),
    });
    expect(registry.getContributions("protocols")).toEqual([]);
    expect(registry.getContributions("tableTypes")).toEqual([]);
    registry.applyHostSnapshot({
      ...snapshot,
      revision: 2,
      error: { code: "STORE_FAILED", technicalMessage: "Read failed" },
    });
    expect(registry.getContributions("addressTransforms")).toEqual([]);
    expect(
      hostPluginSnapshotSchema.safeParse({ ...snapshot, revision: -1 }).success,
    ).toBe(false);
  });
});
