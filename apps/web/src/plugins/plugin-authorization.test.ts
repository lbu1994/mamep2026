// @vitest-environment jsdom
import { extensionResources, packageContent } from "@mamep2026/plugin-api/host";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ok } from "@mamep2026/domain";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import {
  createPluginApproval,
  createPluginIntegrity,
  pluginManifestSchema,
  type PluginRemoteRuntime,
  type StoredPlugin,
  type PluginStoreData,
} from "@mamep2026/plugin-api/host";
import {
  createWebPluginRemoteRuntime,
  loadWebPluginEntry,
} from "@mamep2026/platform-web";
import { BrowserAppHost } from "../hosts/browser/AppHost";

const { hash } = vi.hoisted(() => {
  const contents = new Map<string, string>();
  return {
    hash: async (content: string) => {
      const existing = contents.get(content);
      if (existing !== undefined) return existing;
      const digest = (contents.size + 1).toString(16).padStart(64, "0");
      contents.set(content, digest);
      return digest;
    },
  };
});

vi.mock("@mamep2026/platform-web", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@mamep2026/platform-web")>();
  return {
    ...original,
    createWebPluginRemoteRuntime: vi.fn(),
    loadWebPluginEntry: vi.fn(),
    hashPluginContent: hash,
  };
});

const manifest = pluginManifestSchema.parse({
  id: "consent",
  name: "Consent",
  description: "Test consent",
  version: "1.0.0",
  apiVersion: "0.0",
  platform: { web: true, node: false },
  permissions: ["communication", "device-write"],
});
const runtimes: PluginRemoteRuntime[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  delete manifest.executionRequirements;
  runtimes.length = 0;
  const createRuntime = () => {
    const runtime: PluginRemoteRuntime = {
      load: vi.fn(async () => ok(manifest)),
      activate: vi.fn(async () => {}),
      deactivate: vi.fn(async () => {}),
      dispose: vi.fn(async () => {}),
    };
    runtimes.push(runtime);
    return runtime;
  };
  vi.mocked(createWebPluginRemoteRuntime).mockImplementation(createRuntime);
  vi.mocked(loadWebPluginEntry).mockResolvedValue(
    ok({ manifest, activate: () => {} }),
  );
});

async function packageText(entrySource: string) {
  return JSON.stringify({
    format: "mamep-plugin",
    schemaVersion: 0,
    manifest,
    resources: extensionResources(entrySource),
    integrity: await createPluginIntegrity(
      packageContent(manifest, extensionResources(entrySource)),
      hash,
    ),
  });
}

function fixture(plugins: StoredPlugin[] = []) {
  const store = {
    load: vi.fn(async () => ok<PluginStoreData>({ schemaVersion: 0, plugins })),
    save: vi.fn(async (_data: PluginStoreData) => ok(undefined)),
  };
  const host = new BrowserAppHost({
    platform: null,
    repository: new InMemoryWorkspaceRepository(),
    mockTransport: true,
    pluginStore: store,
    yieldToMainThread: async () => {},
  });
  return { host, store };
}

describe("host consent and runtime lifecycle", () => {
  it("revokes JSON preview consent on cancellation or replacement", async () => {
    const text = JSON.stringify({
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest,
      resources: extensionResources("original"),
      integrity: await createPluginIntegrity(
        packageContent(manifest, extensionResources("original")),
        hash,
      ),
    });
    const { host } = fixture();
    try {
      const controller = new AbortController();
      const cancelled = host.previewPluginEntry(
        text,
        "isolated",
        controller.signal,
      );
      controller.abort();
      expect((await cancelled).ok).toBe(false);
      expect((await host.installPluginEntry(text, "isolated")).ok).toBe(false);
      const replacement = await packageText("replacement");
      const stale = host.previewPluginEntry(text, "isolated");
      const current = host.previewPluginEntry(replacement, "isolated");
      expect((await stale).ok).toBe(false);
      expect((await current).ok).toBe(true);
      expect((await host.installPluginEntry(replacement, "isolated")).ok).toBe(
        true,
      );
      expect(host.pluginRegistry.getResources(manifest.id)?.[0]?.content).toBe(
        "replacement",
      );
    } finally {
      await host.dispose();
    }
  });

  it("rejects an exported manifest that differs from the JSON confirmation before activation", async () => {
    const text = JSON.stringify({
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest,
      resources: extensionResources("source"),
      integrity: await createPluginIntegrity(
        packageContent(manifest, extensionResources("source")),
        hash,
      ),
    });
    const activate = vi.fn(async () => {});
    const dispose = vi.fn(async () => {});
    vi.mocked(createWebPluginRemoteRuntime).mockReturnValueOnce({
      load: async () => ok({ ...manifest, version: "2.0.0" }),
      activate,
      dispose,
    });
    const { host } = fixture();
    try {
      expect((await host.previewPluginEntry(text, "isolated")).ok).toBe(true);
      expect((await host.installPluginEntry(text, "isolated")).ok).toBe(false);
      expect(activate).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledOnce();
      expect(host.pluginRegistry.list()).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  it("previews JSON without importing source and persists integrity after confirmation", async () => {
    const entrySource = "// package source\r\n";
    const integrity = await createPluginIntegrity(
      packageContent(manifest, extensionResources(entrySource)),
      hash,
    );
    const text = JSON.stringify({
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest,
      resources: extensionResources(entrySource),
      integrity,
    });
    const { host } = fixture();
    try {
      expect((await host.previewPluginEntry(text, "isolated")).ok).toBe(true);
      expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
      expect((await host.installPluginEntry(text, "isolated")).ok).toBe(true);
      expect(vi.mocked(createWebPluginRemoteRuntime).mock.calls[0]?.[0]).toBe(
        entrySource,
      );
      expect(host.pluginRegistry.snapshot().plugins[0]).toMatchObject({
        resources: extensionResources(entrySource),
        integrity,
      });
    } finally {
      await host.dispose();
    }
  });

  it("rejects corrupted JSON before preview or execution and preserves installed plugins", async () => {
    const entrySource = "original";
    const integrity = await createPluginIntegrity(
      packageContent(manifest, extensionResources(entrySource)),
      hash,
    );
    const { host } = fixture();
    try {
      await host.previewPluginEntry(await packageText(entrySource), "isolated");
      expect(
        (
          await host.installPluginEntry(
            await packageText(entrySource),
            "isolated",
          )
        ).ok,
      ).toBe(true);
      const saved = host.pluginRegistry.snapshot();
      vi.clearAllMocks();
      const text = JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest,
        resources: extensionResources("changed"),
        integrity,
      });
      const result = await host.previewPluginEntry(text, "isolated");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("PLUGIN_PACKAGE_INVALID");
      expect((await host.installPluginEntry(text, "isolated")).ok).toBe(false);
      expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
      expect(loadWebPluginEntry).not.toHaveBeenCalled();
      expect(host.pluginRegistry.snapshot()).toEqual(saved);
    } finally {
      await host.dispose();
    }
  });

  it.each(["same-process", "isolated"] as const)(
    "retains corrupted %s records disabled and rejects enabling before import",
    async (executionMode) => {
      manifest.executionRequirements = {
        version: 0,
        requiredExecution: executionMode,
      };
      const record: StoredPlugin = {
        manifest,
        enabled: true,
        executionMode,
        resources: extensionResources("changed"),
        integrity: await createPluginIntegrity(
          packageContent(manifest, extensionResources("original")),
          hash,
        ),
      };
      // Even a matching approval cannot bypass an invalid source digest.
      record.approval = await createPluginApproval(record, hash);
      const { host } = fixture([record]);
      try {
        await host.startPlugins();
        expect(host.pluginRegistry.snapshot().plugins[0]).toMatchObject({
          resources: extensionResources("changed"),
          enabled: false,
          integrity: record.integrity,
        });
        const enabled = await host.setPluginEnabled(manifest.id, true);
        expect(enabled.ok).toBe(false);
        if (!enabled.ok)
          expect(enabled.error.code).toBe("PLUGIN_PACKAGE_INVALID");
        expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
        expect(loadWebPluginEntry).not.toHaveBeenCalled();
      } finally {
        await host.dispose();
      }
    },
  );

  it.each(["same-process", "isolated"] as const)(
    "rejects a requested %s mode that differs from the manifest before loading",
    async (requested) => {
      manifest.executionRequirements = {
        version: 0,
        requiredExecution:
          requested === "isolated" ? "same-process" : "isolated",
      };
      const { host } = fixture();
      await host.previewPluginEntry(await packageText("source"), "isolated");
      expect(
        (await host.installPluginEntry(await packageText("source"), requested))
          .ok,
      ).toBe(false);
      expect(loadWebPluginEntry).not.toHaveBeenCalled();
      expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
      await host.dispose();
    },
  );

  it("installs a declared same-process plugin only after a matching preview and confirmation", async () => {
    manifest.executionRequirements = {
      version: 0,
      requiredExecution: "same-process",
      reason: "Registers a codec.",
    };
    const { host } = fixture();
    expect(
      (
        await host.installPluginEntry(
          await packageText("source"),
          "same-process",
        )
      ).ok,
    ).toBe(false);
    await host.previewPluginEntry(await packageText("source"), "isolated");
    expect(loadWebPluginEntry).not.toHaveBeenCalled();
    expect(
      (
        await host.installPluginEntry(
          await packageText("source"),
          "same-process",
        )
      ).ok,
    ).toBe(true);
    expect(loadWebPluginEntry).toHaveBeenCalledExactlyOnceWith("source");
    expect(host.pluginRegistry.snapshot().plugins[0]).toMatchObject({
      manifest: { executionRequirements: manifest.executionRequirements },
      executionMode: "same-process",
      approval: { version: 0 },
    });
    await host.dispose();
  });

  it.each(["same-process", "isolated"] as const)(
    "restores disabled %s metadata, loads once on enable, and stays disabled after another restart",
    async (executionMode) => {
      manifest.executionRequirements = {
        version: 0,
        requiredExecution: executionMode,
      };
      const record: StoredPlugin = {
        manifest,
        enabled: false,
        resources: extensionResources("disabled source"),
        executionMode,
      };
      record.integrity = await createPluginIntegrity(
        packageContent(record.manifest, record.resources),
        hash,
      );
      record.approval = await createPluginApproval(record, hash);
      const activate = vi.fn();
      const deactivate = vi.fn();
      vi.mocked(loadWebPluginEntry).mockResolvedValue(
        ok({ manifest, activate, deactivate }),
      );
      const { host, store } = fixture([record]);
      try {
        await host.startPlugins();
        expect(host.pluginRegistry.snapshot().plugins).toEqual([record]);
        expect(host.pluginRegistry.getRuntime(manifest.id)).toBeUndefined();
        expect(host.pluginRegistry.getLifecycleState(manifest.id)).toBe(
          "registered",
        );
        expect(loadWebPluginEntry).not.toHaveBeenCalled();
        expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
        expect(activate).not.toHaveBeenCalled();
        expect(runtimes).toHaveLength(0);

        expect((await host.setPluginEnabled(manifest.id, true)).ok).toBe(true);
        expect(host.pluginRegistry.isEnabled(manifest.id)).toBe(true);
        if (executionMode === "same-process") {
          expect(loadWebPluginEntry).toHaveBeenCalledExactlyOnceWith(
            record.resources?.[0]?.content,
          );
          expect(activate).toHaveBeenCalledOnce();
          expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
        } else {
          expect(createWebPluginRemoteRuntime).toHaveBeenCalledOnce();
          expect(runtimes[0]?.load).toHaveBeenCalledOnce();
          expect(runtimes[0]?.activate).toHaveBeenCalledOnce();
          expect(loadWebPluginEntry).not.toHaveBeenCalled();
        }

        expect((await host.setPluginEnabled(manifest.id, false)).ok).toBe(true);
        expect(host.pluginRegistry.snapshot().plugins).toEqual([record]);
        expect(store.save.mock.calls.at(-1)?.[0].plugins).toEqual([record]);
        if (executionMode === "same-process") {
          expect(deactivate).toHaveBeenCalledOnce();
          expect(activate).toHaveBeenCalledOnce();
        } else {
          expect(runtimes[0]?.deactivate).toHaveBeenCalledOnce();
          expect(runtimes[0]?.dispose).toHaveBeenCalledOnce();
          expect(runtimes[0]?.activate).toHaveBeenCalledOnce();
        }

        const restarted = fixture(host.pluginRegistry.snapshot().plugins);
        const imports = vi.mocked(loadWebPluginEntry).mock.calls.length;
        const creations = vi.mocked(createWebPluginRemoteRuntime).mock.calls
          .length;
        try {
          await restarted.host.startPlugins();
          expect(restarted.host.pluginRegistry.snapshot().plugins).toEqual([
            record,
          ]);
          expect(loadWebPluginEntry).toHaveBeenCalledTimes(imports);
          expect(createWebPluginRemoteRuntime).toHaveBeenCalledTimes(creations);
          expect(
            restarted.host.pluginRegistry.getRuntime(manifest.id),
          ).toBeUndefined();
        } finally {
          await restarted.host.dispose();
        }
      } finally {
        await host.dispose();
      }
    },
  );

  it("revokes a completed preview on cancel and reloads only newly confirmed source", async () => {
    const { host } = fixture();
    const controller = new AbortController();
    await host.previewPluginEntry(
      await packageText("source"),
      "isolated",
      controller.signal,
    );
    controller.abort();
    expect(
      (await host.installPluginEntry(await packageText("source"), "isolated"))
        .ok,
    ).toBe(false);
    expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
    await host.previewPluginEntry(await packageText("source"), "isolated");
    expect(
      (await host.installPluginEntry(await packageText("source"), "isolated"))
        .ok,
    ).toBe(true);
    expect(createWebPluginRemoteRuntime).toHaveBeenCalledOnce();
    expect(runtimes).toHaveLength(1);
    await host.dispose();
  });

  it.each(["source", "export const manifest = {};", JSON.stringify(manifest)])(
    "rejects unwrapped input before runtime creation",
    async (input) => {
      const { host } = fixture();
      expect((await host.previewPluginEntry(input, "isolated")).ok).toBe(false);
      expect((await host.installPluginEntry(input, "isolated")).ok).toBe(false);
      expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
      expect(loadWebPluginEntry).not.toHaveBeenCalled();
      await host.dispose();
    },
  );

  it.each(["mode", "manifest", "permissions", "missing"] as const)(
    "rejects %s tampering on restart and explicit enable before executing source",
    async (change) => {
      manifest.executionRequirements = {
        version: 0,
        requiredExecution: change === "mode" ? "isolated" : "same-process",
      };
      const record: StoredPlugin = {
        manifest,
        enabled: true,
        resources: extensionResources("approved source"),
        executionMode: change === "mode" ? "isolated" : "same-process",
      };
      const approval = await createPluginApproval(record, hash);
      const tampered: StoredPlugin = { ...record, approval };
      if (change === "mode") tampered.executionMode = "same-process";
      if (change === "manifest")
        tampered.manifest = { ...manifest, version: "2.0.0" };
      if (change === "permissions")
        tampered.approval = { ...approval, permissions: [] };
      if (change === "missing") delete tampered.approval;
      const { host } = fixture([tampered]);
      await host.startPlugins();
      expect(host.pluginRegistry.isEnabled(manifest.id)).toBe(false);
      expect((await host.setPluginEnabled(manifest.id, true)).ok).toBe(false);
      expect(loadWebPluginEntry).not.toHaveBeenCalled();
      expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
      expect(host.pluginRegistry.getResources(manifest.id)?.[0]?.content).toBe(
        "approved source",
      );
      await host.dispose();
    },
  );

  it("does not replace a same-source reinstall with an older enable operation", async () => {
    manifest.executionRequirements = {
      version: 0,
      requiredExecution: "same-process",
    };
    const record: StoredPlugin = {
      manifest,
      enabled: false,
      resources: extensionResources("source"),
      executionMode: "same-process",
    };
    record.integrity = await createPluginIntegrity(
      packageContent(record.manifest, record.resources),
      hash,
    );
    const { host } = fixture([
      { ...record, approval: await createPluginApproval(record, hash) },
    ]);
    await host.startPlugins();
    let release:
      | ((value: Awaited<ReturnType<typeof loadWebPluginEntry>>) => void)
      | undefined;
    let entered: (() => void) | undefined;
    const loading = new Promise<void>((resolve) => {
      entered = resolve;
    });
    vi.mocked(loadWebPluginEntry).mockImplementationOnce(() => {
      entered?.();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const enable = host.setPluginEnabled(manifest.id, true);
    await loading;
    host.pluginRegistry.unregister(manifest.id);
    delete manifest.executionRequirements;
    await host.previewPluginEntry(await packageText("source"), "isolated");
    expect(
      (await host.installPluginEntry(await packageText("source"), "isolated"))
        .ok,
    ).toBe(true);
    release?.(ok({ manifest, activate: () => {} }));
    expect((await enable).ok).toBe(false);
    expect(host.pluginRegistry.snapshot().plugins[0]?.executionMode).toBe(
      "isolated",
    );
    expect(host.pluginRegistry.isEnabled(manifest.id)).toBe(true);
    await host.dispose();
  });

  it("does not import same-process code when the host closes during approval", async () => {
    manifest.executionRequirements = {
      version: 0,
      requiredExecution: "same-process",
    };
    const { host } = fixture();
    await host.previewPluginEntry(await packageText("source"), "same-process");
    const install = host.installPluginEntry(
      await packageText("source"),
      "same-process",
    );
    await host.dispose();
    expect((await install).ok).toBe(false);
    expect(loadWebPluginEntry).not.toHaveBeenCalled();
    const runtimeCount = runtimes.length;
    expect(
      (await host.previewPluginEntry(await packageText("source"), "isolated"))
        .ok,
    ).toBe(false);
    expect(runtimes).toHaveLength(runtimeCount);
  });

  it("does not finish an enable operation after the user disables the plugin", async () => {
    const record: StoredPlugin = {
      manifest,
      enabled: false,
      resources: extensionResources("source"),
      executionMode: "isolated",
    };
    record.integrity = await createPluginIntegrity(
      packageContent(record.manifest, record.resources),
      hash,
    );
    const { host } = fixture([
      { ...record, approval: await createPluginApproval(record, hash) },
    ]);
    await host.startPlugins();
    let completeLoad:
      ((value: ReturnType<typeof ok<typeof manifest>>) => void) | undefined;
    let entered: (() => void) | undefined;
    const loading = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const dispose = vi.fn(async () => {});
    vi.mocked(createWebPluginRemoteRuntime).mockImplementationOnce(() => ({
      load: () => {
        entered?.();
        return new Promise((resolve) => {
          completeLoad = resolve;
        });
      },
      activate: vi.fn(async () => {}),
      dispose,
    }));
    const enable = host.setPluginEnabled(manifest.id, true);
    await loading;
    await host.setPluginEnabled(manifest.id, false);
    completeLoad?.(ok(manifest));
    expect((await enable).ok).toBe(false);
    expect(host.pluginRegistry.isEnabled(manifest.id)).toBe(false);
    expect(host.pluginRegistry.getResources(manifest.id)?.[0]?.content).toBe(
      "source",
    );
    expect(dispose).toHaveBeenCalledOnce();
    await host.dispose();
  });

  it("disposes preview immediately and requires matching preview before installation", async () => {
    const { host } = fixture();
    expect(
      (await host.installPluginEntry(await packageText("source"), "isolated"))
        .ok,
    ).toBe(false);
    expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
    expect(
      (
        await host.previewPluginEntry(
          await packageText("source"),
          "same-process",
        )
      ).ok,
    ).toBe(true);
    expect(loadWebPluginEntry).not.toHaveBeenCalled();
    expect(runtimes).toHaveLength(0);
    expect(
      (await host.installPluginEntry("different source", "isolated")).ok,
    ).toBe(false);
    await host.previewPluginEntry(await packageText("source"), "isolated");
    expect(
      (await host.installPluginEntry(await packageText("source"), "isolated"))
        .ok,
    ).toBe(true);
    expect(
      host.pluginRegistry.snapshot().plugins[0]?.approval?.permissions,
    ).toEqual(["communication", "device-write"]);
    await host.dispose();
  });

  it("preserves unapproved or disabled executable records without evaluating source", async () => {
    manifest.executionRequirements = {
      version: 0,
      requiredExecution: "same-process",
    };
    const record: StoredPlugin = {
      manifest,
      enabled: true,
      resources: extensionResources("source"),
      executionMode: "same-process",
    };
    const { host } = fixture([record]);
    await host.startPlugins();
    expect(loadWebPluginEntry).not.toHaveBeenCalled();
    expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
    expect(host.pluginRegistry.getResources(manifest.id)?.[0]?.content).toBe(
      "source",
    );
    expect(host.pluginRegistry.isEnabled(manifest.id)).toBe(false);
    expect((await host.setPluginEnabled(manifest.id, true)).ok).toBe(false);
    await host.dispose();
    record.integrity = await createPluginIntegrity(
      packageContent(record.manifest, record.resources),
      hash,
    );
    const approved = {
      ...record,
      enabled: false,
      approval: await createPluginApproval(record, hash),
    };
    const second = fixture([approved]);
    await second.host.startPlugins();
    expect(loadWebPluginEntry).not.toHaveBeenCalled();
    expect((await second.host.setPluginEnabled(manifest.id, true)).ok).toBe(
      true,
    );
    expect(loadWebPluginEntry).toHaveBeenCalledOnce();
    await second.host.dispose();
  });

  it("rejects a source change before importing approved same-process code", async () => {
    manifest.executionRequirements = {
      version: 0,
      requiredExecution: "same-process",
    };
    const record: StoredPlugin = {
      manifest,
      enabled: true,
      resources: extensionResources("original"),
      executionMode: "same-process",
    };
    const { host } = fixture([
      {
        ...record,
        resources: extensionResources("changed"),
        approval: await createPluginApproval(record, hash),
      },
    ]);
    await host.startPlugins();
    expect(loadWebPluginEntry).not.toHaveBeenCalled();
    expect(host.pluginRegistry.isEnabled(manifest.id)).toBe(false);
    await host.dispose();
  });

  it("does not persist runtime teardown as plugin uninstall", async () => {
    const { host, store } = fixture([{ manifest, enabled: true }]);
    await host.startPlugins();
    await host.pluginRegistry.setEnabled(manifest.id, false);
    await host.flushPlugins();
    expect(store.save).toHaveBeenCalled();
    const count = store.save.mock.calls.length;
    await host.dispose();
    expect(store.save.mock.calls).toHaveLength(count);
    expect(store.save.mock.calls.at(-1)?.[0].plugins).toHaveLength(1);
  });

  it("does not restore or subscribe after a pending store load outlives the host", async () => {
    const { host, store } = fixture();
    let release:
      ((value: ReturnType<typeof ok<PluginStoreData>>) => void) | undefined;
    store.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const start = host.startPlugins();
    await host.dispose();
    release?.(ok({ schemaVersion: 0, plugins: [{ manifest, enabled: true }] }));
    await start;
    expect(host.pluginRegistry.list()).toEqual([]);
    expect(store.save).not.toHaveBeenCalled();
  });
});

describe("device JSON installation", () => {
  const file = (version: string) =>
    JSON.stringify({
      schemaVersion: 0,
      publisher: "demo",
      id: "meter",
      name: "Meter",
      version,
      addressSpaces: {
        main: {
          tableTypes: ["holding-register"],
          registers: [{ id: "status", address: 100, name: "Status" }],
        },
      },
    });
  it("installs, restores and replaces only the confirmed source without loading code", async () => {
    const { host, store } = fixture();
    try {
      await host.startPlugins();
      const first = file("1.0.0");
      expect(await host.previewPluginEntry(first, "isolated")).toMatchObject({
        ok: true,
      });
      expect(await host.installPluginEntry(first, "isolated")).toMatchObject({
        ok: true,
      });
      const saved = store.save.mock.calls.at(-1)?.[0];
      expect(saved?.plugins[0]?.resources?.[0]?.content).toBe(first);
      expect(
        host.pluginRegistry.getContributions("deviceDescriptions"),
      ).toMatchObject([{ payload: { source: "device.json" } }]);
      const restored = fixture(saved?.plugins).host;
      try {
        await restored.startPlugins();
        expect(
          restored.pluginRegistry.getContributions("deviceDescriptions"),
        ).toHaveLength(1);
      } finally {
        await restored.dispose();
      }
      const replacement = file("2.0.0");
      expect((await host.previewPluginEntry(replacement, "isolated")).ok).toBe(
        true,
      );
      expect((await host.installPluginEntry(replacement, "isolated")).ok).toBe(
        true,
      );
      expect(
        host.pluginRegistry.getResources("device-demo--meter")?.[0]?.content,
      ).toBe(replacement);
      expect(
        (
          await host.previewPluginEntry(
            replacement.replace("100", "-1"),
            "isolated",
          )
        ).ok,
      ).toBe(false);
      expect(
        host.pluginRegistry.getResources("device-demo--meter")?.[0]?.content,
      ).toBe(replacement);
      expect(createWebPluginRemoteRuntime).not.toHaveBeenCalled();
      expect(loadWebPluginEntry).not.toHaveBeenCalled();
    } finally {
      await host.dispose();
    }
  });
});
