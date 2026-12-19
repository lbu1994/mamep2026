import { extensionResources, packageContent } from "@mamep2026/plugin-api/host";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createPluginApproval,
  createPluginIntegrity,
  getRequiredPluginExecution,
  pluginManifestSchema,
  type StoredPlugin,
} from "@mamep2026/plugin-api/host";
import { createHostPluginRuntime } from "@mamep2026/platform-node/plugin";
import {
  createPluginTestHarness,
  MemoryPluginStore,
} from "@mamep2026/test-kit/plugin";
import * as entry from "../../src/plugin";

let source = "";
const manifest = pluginManifestSchema.parse(entry.manifest);
const hash = async (content: string) =>
  createHash("sha256").update(content).digest("hex");

beforeAll(async () => {
  const built = await build({
    entryPoints: [fileURLToPath(new URL("../../src/plugin.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2020",
  });
  source = built.outputFiles[0]?.text ?? "";
  expect(source).not.toBe("");
}, 30_000);

async function approved(): Promise<StoredPlugin> {
  const record: StoredPlugin = {
    manifest,
    enabled: true,
    resources: extensionResources(source),
    integrity: await createPluginIntegrity(
      packageContent(manifest, extensionResources(source)),
      hash,
    ),
    executionMode: "same-process",
  };
  return { ...record, approval: await createPluginApproval(record, hash) };
}

describe("custom-function-code installation and lifecycle integration", () => {
  it("revokes every contribution on disable, restores on enable and persists uninstall", async () => {
    const store = new MemoryPluginStore();
    const fixture = createPluginTestHarness(store);
    const record = await approved();
    const runtime = createHostPluginRuntime({ store });
    fixture.registry.configureHostContributions(true);
    const sync = async () => {
      expect((await fixture.persistence.flush()).ok).toBe(true);
      await runtime.sync();
      fixture.registry.applyHostSnapshot(runtime.getSnapshot());
    };
    const checkActive = () => {
      expect(runtime.getCodecRegistry().get(`${manifest.id}:standard`)).toBeDefined();
      expect(
        runtime.getSnapshot().plugins[0]?.contributions.dataTypeIds,
      ).toEqual(["custom-function-code:scaled"]);
    };
    const checkInactive = () => {
      expect(runtime.getCodecRegistry().get(`${manifest.id}:standard`)).toBeUndefined();
      expect(
        runtime
          .getSnapshot()
          .plugins.flatMap((plugin) => plugin.contributions.dataTypeIds),
      ).toEqual([]);
    };
    try {
      expect(getRequiredPluginExecution(manifest)).toBe("same-process");
      expect(
        fixture.registry.register(manifest, {
          source: "installed",
          runtime: entry,
          resources: extensionResources(source),
          integrity: await createPluginIntegrity(
            packageContent(manifest, extensionResources(source)),
            hash,
          ),
          executionMode: "same-process",
          ...(record.approval === undefined
            ? {}
            : { approval: record.approval }),
        }).ok,
      ).toBe(true);
      await sync();
      checkActive();
      for (const point of Object.keys(manifest.contributes))
        expect(fixture.registry.getContributions(point)).toHaveLength(1);
      await fixture.registry.setEnabled(manifest.id, false);
      await sync();
      checkInactive();
      for (const point of Object.keys(manifest.contributes))
        expect(fixture.registry.getContributions(point)).toEqual([]);
      expect((await fixture.persistence.flush()).ok).toBe(true);
      const saved = (await store.load()).value;
      expect(saved.plugins).toEqual([{ ...record, enabled: false }]);
      await fixture.registry.setEnabled(manifest.id, true);
      await sync();
      checkActive();
      expect(fixture.registry.unregister(manifest.id).ok).toBe(true);
      await sync();
      checkInactive();
      expect((await fixture.persistence.flush()).ok).toBe(true);
      expect((await store.load()).value.plugins).toEqual([]);
    } finally {
      runtime.dispose();
      await fixture.dispose();
    }
  });

  it.each(["unapproved", "mode", "source", "disabled"] as const)(
    "does not activate a %s stored entry and accepts a fresh approval",
    async (change) => {
      const record = await approved();
      const changed: StoredPlugin = { ...record };
      if (change === "unapproved") delete changed.approval;
      if (change === "mode") changed.executionMode = "isolated";
      if (change === "source")
        changed.resources = extensionResources(
          source + "\n// Changed source\n",
        );
      if (change === "disabled") changed.enabled = false;
      const store = new MemoryPluginStore({
        schemaVersion: 0,
        plugins: [changed],
      });
      const runtime = createHostPluginRuntime({ store });
      try {
        await runtime.sync();
        expect(
          runtime
            .getSnapshot()
            .plugins.some((plugin) => plugin.stage === "active"),
        ).toBe(false);
        expect(
          runtime
            .getSnapshot()
            .plugins.every((plugin) =>
              Object.values(plugin.contributions).every(
                (ids) => ids.length === 0,
              ),
            ),
        ).toBe(true);
        expect(
          (await store.save({ schemaVersion: 0, plugins: [record] })).ok,
        ).toBe(true);
        await runtime.sync();
        expect(runtime.getSnapshot().plugins[0]).toMatchObject({
          pluginId: manifest.id,
          stage: "active",
        });
        runtime.dispose();
        const restored = createHostPluginRuntime({ store });
        try {
          await restored.sync();
          expect(restored.getSnapshot().plugins[0]).toMatchObject({
            pluginId: manifest.id,
            stage: "active",
          });
          await store.save({ schemaVersion: 0, plugins: [] });
          await restored.sync();
          expect(restored.getSnapshot().plugins).toEqual([]);
        } finally {
          restored.dispose();
        }
      } finally {
        runtime.dispose();
      }
    },
  );
});
