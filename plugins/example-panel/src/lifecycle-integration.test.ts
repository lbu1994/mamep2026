import { describe, expect, it } from "vitest";
import { PANELS_CONTRIBUTION_SCHEMA } from "@mamep2026/plugin-api/host";
import {
  createPluginTestHarness,
  MemoryPluginStore,
} from "@mamep2026/test-kit/plugin";
import { examplePanelManifest as manifest } from "./plugin";

describe("example-panel contribution and persistence integration", () => {
  it("publishes the shipped contribution only after registration and removes it on disable", async () => {
    const fixture = createPluginTestHarness();
    const contributions = () => fixture.registry.getContributions("panels");
    try {
      expect(contributions()).toEqual([]);
      expect(fixture.registry.snapshot().plugins).toEqual([]);
      expect(
        fixture.registry.register(manifest, { source: "installed" }).ok,
      ).toBe(true);
      expect(contributions()).toHaveLength(1);
      const payload = PANELS_CONTRIBUTION_SCHEMA.parse(
        contributions()[0]?.payload,
      );
      expect(payload).toMatchObject([
        {
          id: "overview",
          titleKey: "plugins.examplePanelTitle",
          title: { "en-US": "Example Panel" },
        },
      ]);
      expect(fixture.registry.getRuntime(manifest.id)).toBeUndefined();
      await fixture.registry.setEnabled(manifest.id, false);
      expect(contributions()).toEqual([]);
      await fixture.registry.setEnabled(manifest.id, true);
      expect(
        PANELS_CONTRIBUTION_SCHEMA.parse(contributions()[0]?.payload),
      ).toEqual(payload);
      expect(fixture.registry.unregister(manifest.id).ok).toBe(true);
      expect(contributions()).toEqual([]);
    } finally {
      await fixture.dispose();
    }
  });

  it("restores a disabled snapshot without contributions and persists uninstall", async () => {
    const store = new MemoryPluginStore();
    const original = createPluginTestHarness(store);
    const restored = createPluginTestHarness(store);
    const removed = createPluginTestHarness(store);
    try {
      expect(
        original.registry.register(manifest, { source: "installed" }).ok,
      ).toBe(true);
      await original.registry.setEnabled(manifest.id, false);
      expect((await original.persistence.flush()).ok).toBe(true);
      const saved = await store.load();
      expect(saved.value.plugins).toEqual([{ manifest, enabled: false }]);
      await original.dispose();
      restored.registry.hydrate(saved.value);
      expect(restored.registry.isEnabled(manifest.id)).toBe(false);
      expect(restored.registry.getContributions("panels")).toEqual([]);
      await restored.registry.setEnabled(manifest.id, true);
      expect(restored.registry.getContributions("panels")).toHaveLength(1);
      expect(restored.registry.unregister(manifest.id).ok).toBe(true);
      expect((await restored.persistence.flush()).ok).toBe(true);
      removed.registry.hydrate((await store.load()).value);
      expect(removed.registry.list()).toEqual([]);
      expect(removed.registry.getContributions("panels")).toEqual([]);
      // A saved snapshot is independent of later registry changes.
      expect(saved.value.plugins).toEqual([{ manifest, enabled: false }]);
    } finally {
      await original.dispose();
      await restored.dispose();
      await removed.dispose();
    }
  });
});
