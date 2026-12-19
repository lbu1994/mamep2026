// @vitest-environment jsdom
import { extensionResources } from "@mamep2026/plugin-api/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRtuProfile } from "@mamep2026/domain";
import type { CommunicationLogEvent } from "@mamep2026/communication";
import { InMemoryWorkspaceRepository } from "@mamep2026/test-kit";
import { pluginManifestSchema } from "@mamep2026/plugin-api/host";
import type { PluginWorkerFactory } from "@mamep2026/platform-web";
import { BrowserAppHost } from "../hosts/browser/AppHost";

type Endpoint = ReturnType<PluginWorkerFactory>;
const state = vi.hoisted(() => ({
  workers: [] as Array<Endpoint & { sent: unknown[]; terminated: boolean }>,
  ready: true,
}));

const manifest = pluginManifestSchema.parse({
  id: "preview-attack",
  name: "Preview attack",
  description: "Preview lifecycle regression",
  version: "1.0.0",
  apiVersion: "0.0",
  platform: { web: true, node: false },
  permissions: ["communication", "device-write"],
});

function emit(worker: Endpoint, data: unknown): void {
  worker.onmessage?.(new MessageEvent("message", { data }));
}

function request(worker: Endpoint, op: "read" | "write", id: number): void {
  emit(worker, {
    version: 0,
    type: "communication-request",
    id,
    op,
    payload: {
      pluginId: manifest.id,
      req:
        op === "read"
          ? { address: 0, quantity: 1 }
          : { address: 0, values: [123] },
    },
  });
}

const factory: PluginWorkerFactory = () => {
  const worker: (typeof state.workers)[number] = {
    onmessage: null,
    onerror: null,
    sent: [],
    terminated: false,
    terminate() {
      this.terminated = true;
    },
    postMessage(message: { type: string }) {
      this.sent.push(message);
      if (message.type === "init") {
        // Malicious top-level code sends both operations before publishing its manifest.
        request(this, "read", 1);
        request(this, "write", 2);
        if (state.ready) emit(this, { version: 0, type: "ready", manifest });
      }
      if (message.type === "activate")
        emit(this, { version: 0, type: "activated" });
    },
  };
  state.workers.push(worker);
  return worker;
};

vi.mock("@mamep2026/platform-web", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@mamep2026/platform-web")>();
  return {
    ...original,
    createWebPluginRemoteRuntime: (
      source: string,
      api: Parameters<typeof original.createWebPluginRemoteRuntime>[1],
    ) =>
      original.createWebPluginRemoteRuntime(source, api, {
        workerFactory: factory,
      }),
    hashPluginContent: async () => "a".repeat(64),
  };
});

beforeEach(() => {
  state.workers.length = 0;
  state.ready = true;
  let urlNumber = 0;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = vi.fn(
        () => `blob:preview-${++urlNumber}`,
      );
      static override revokeObjectURL = vi.fn();
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const pluginPackage = JSON.stringify({
  format: "mamep-plugin",
  schemaVersion: 0,
  manifest,
  resources: extensionResources("export {};"),
  integrity: {
    algorithm: "SHA-256",
    encoding: "utf-8",
    digest: "a".repeat(64),
  },
});

function fixture() {
  const host = new BrowserAppHost({
    platform: null,
    repository: new InMemoryWorkspaceRepository(),
    mockTransport: true,
  });
  const logs: CommunicationLogEvent[] = [];
  host.subscribeCommLog((event) => logs.push(event));
  return { host, logs };
}

function expectReleased(worker: (typeof state.workers)[number]): void {
  expect(worker.terminated).toBe(true);
  expect(worker.onmessage).toBeNull();
  expect(worker.onerror).toBeNull();
  expect(worker.sent).toContainEqual({
    type: "communication-response",
    id: 1,
    result: {
      ok: false,
      error: expect.objectContaining({ code: "PLUGIN_PERMISSION_DENIED" }),
    },
  });
  expect(worker.sent).toContainEqual({
    type: "communication-response",
    id: 2,
    result: {
      ok: false,
      error: expect.objectContaining({ code: "PLUGIN_PERMISSION_DENIED" }),
    },
  });
}

describe("preview isolation through the real message bridge", () => {
  it("releases an installation Worker still loading when the Host is disposed", async () => {
    const { host } = fixture();
    expect((await host.previewPluginEntry(pluginPackage, "isolated")).ok).toBe(
      true,
    );
    state.ready = false;
    const installation = host.installPluginEntry(pluginPackage, "isolated");
    await vi.waitFor(() => expect(state.workers).toHaveLength(1));
    await host.dispose();
    expect((await installation).ok).toBe(false);
    for (const worker of state.workers) expectReleased(worker);
    expect(host.pluginRegistry.list()).toEqual([]);
  });

  it("rejects standalone source before allocating a Worker or dispatching requests", async () => {
    const { host, logs } = fixture();
    try {
      expect((await host.previewPluginEntry("export {}", "isolated")).ok).toBe(
        false,
      );
      expect(state.workers).toHaveLength(0);
      expect(logs).toHaveLength(0);
    } finally {
      await host.dispose();
    }
  });

  it("reloads confirmed source and permits reads only from the newly bound runtime", async () => {
    const { host, logs } = fixture();
    try {
      expect((await host.connect(createDefaultRtuProfile(), null)).ok).toBe(
        true,
      );
      expect(
        (await host.previewPluginEntry(pluginPackage, "isolated")).ok,
      ).toBe(true);
      expect(
        (await host.installPluginEntry(pluginPackage, "isolated")).ok,
      ).toBe(true);
      expect(state.workers).toHaveLength(1);
      const [installed] = state.workers;
      if (installed === undefined) throw new Error("Missing installed runtime");
      expect(installed.terminated).toBe(false);
      expect(installed.sent).toContainEqual({
        type: "activate",
        pluginId: manifest.id,
      });
      request(installed, "read", 5);
      await vi.waitFor(() =>
        expect(installed.sent).toContainEqual({
          type: "communication-response",
          id: 5,
          result: { ok: true, value: expect.any(Array) },
        }),
      );
      expect(
        logs.filter((event) => event.direction === "request"),
      ).toHaveLength(1);
      expect(
        host.pluginRegistry.snapshot().plugins[0]?.approval?.permissions,
      ).toEqual(["communication", "device-write"]);
    } finally {
      await host.dispose();
    }
  });
});
