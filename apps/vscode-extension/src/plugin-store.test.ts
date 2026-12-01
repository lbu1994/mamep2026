import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GlobalStatePluginStore,
  type KeyValueMemento,
  type PluginSourceFiles,
} from "./plugin-store";
import type { PluginManifest, PluginStoreData } from "@mamep2026/plugin-api";
import {
  createPluginApproval,
  createPluginIntegrity,
  matchesPluginApproval,
} from "@mamep2026/plugin-api";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let storageRoot: string;
beforeEach(async () => {
  storageRoot = await fs.mkdtemp(join(tmpdir(), "mamep-plugin-store-"));
});
afterEach(async () => {
  await fs.rm(storageRoot, { recursive: true, force: true });
});

function fileIndex(data: PluginStoreData) {
  return { storageVersion: 1, ...data, obsoleteFiles: [] };
}

const manifest: PluginManifest = {
  id: "installed-a",
  name: "Installed A",
  version: "1.0.0",
  apiVersion: "2.0",
  description: "A user-installed plugin",
  requiredCapabilities: [],
  platform: { web: true, node: false },
  permissions: [],
  contributes: { panels: [] },
};

function storeData(): PluginStoreData {
  return { schemaVersion: 7, plugins: [{ manifest, enabled: true }] };
}

function makeMemento(initial?: unknown): {
  memento: KeyValueMemento;
  stored: { value: unknown };
} {
  const stored: { value: unknown } = { value: initial };
  return {
    memento: {
      get: <T>(key: string): T | undefined =>
        key === "mamep2026.plugins" ? (stored.value as T) : undefined,
      update: async (key: string, value: unknown) => {
        if (key === "mamep2026.plugins") stored.value = value;
      },
    },
    stored,
  };
}

describe("GlobalStatePluginStore", () => {
  for (const rejectFirst of [false, true]) {
    it(`serializes snapshots and lets reads wait for the latest save (first failure: ${rejectFirst})`, async () => {
      const updates: Array<{
        value: unknown;
        complete: () => void;
        reject: () => void;
      }> = [];
      let value: unknown;
      const store = new GlobalStatePluginStore(
        {
          get: <T>() => value as T | undefined,
          update: (_key, next) =>
            new Promise<void>((resolve, reject) => {
              updates.push({
                value: next,
                complete: () => {
                  value = next;
                  resolve();
                },
                reject: () => reject(new Error("write failed")),
              });
            }),
        },
        storageRoot,
      );
      const first = store.save({ schemaVersion: 7, plugins: [] });
      const latest = storeData();
      const second = store.save(latest);
      const read = store.load();
      await Promise.resolve();
      expect(updates).toHaveLength(1);
      const earlier = updates[0];
      if (earlier === undefined) throw new Error("First update missing");
      if (rejectFirst) {
        earlier.reject();
        await vi.waitFor(() => expect(updates).toHaveLength(2));
        const restore = updates[1];
        if (restore === undefined)
          throw new Error("Restoration update missing");
        expect(restore.value).toBeUndefined();
        restore.complete();
      } else earlier.complete();
      expect((await first).ok).toBe(!rejectFirst);
      await Promise.resolve();
      expect(updates).toHaveLength(rejectFirst ? 3 : 2);
      const later = updates[rejectFirst ? 2 : 1];
      if (later === undefined) throw new Error("Second update missing");
      expect(later.value).toEqual(fileIndex(latest));
      later.complete();
      expect((await second).ok).toBe(true);
      expect(await read).toEqual({ ok: true, value: latest });
    });
  }

  it("rejects excess pending saves and accepts saves again after the queue drains", async () => {
    let complete: () => void = () => {};
    const stalled = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const store = new GlobalStatePluginStore(
      {
        get: () => undefined,
        update: () => stalled,
      },
      storageRoot,
    );
    const pending = Array.from({ length: 32 }, () => store.save(storeData()));
    const rejected = await store.save(storeData());
    expect(rejected).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_STORE_WRITE_FAILED", retryable: true },
    });
    complete();
    expect((await Promise.all(pending)).every((result) => result.ok)).toBe(
      true,
    );
    expect((await store.save(storeData())).ok).toBe(true);
  });

  it("retains source-bound consent with file storage across store recreation", async () => {
    const hash = async (content: string) =>
      createHash("sha256").update(content).digest("hex");
    const data = storeData();
    const plugin = data.plugins[0];
    if (plugin === undefined) throw new Error("Plugin fixture missing");
    plugin.entrySource = "export function activate() {}";
    plugin.executionMode = "same-process";
    plugin.manifest = {
      ...plugin.manifest,
      executionRequirements: { version: 1, requiredExecution: "same-process" },
    };
    plugin.integrity = await createPluginIntegrity(plugin.entrySource, hash);
    plugin.approval = await createPluginApproval(plugin, hash);
    const values = new Map<string, unknown>();
    const memento: KeyValueMemento = {
      get: <T>(key: string) => values.get(key) as T | undefined,
      update: async (key, value) => {
        values.set(key, structuredClone(value));
      },
    };
    expect(
      (await new GlobalStatePluginStore(memento, storageRoot).save(data)).ok,
    ).toBe(true);
    expect([...values.keys()]).toEqual(["mamep2026.plugins"]);
    const loaded = await new GlobalStatePluginStore(
      memento,
      storageRoot,
    ).load();
    expect(loaded).toEqual({ ok: true, value: data });
    if (!loaded.ok || loaded.value.plugins[0] === undefined)
      throw new Error("Saved plugin missing");
    const restored = loaded.value.plugins[0];
    expect(await matchesPluginApproval(restored, hash)).toBe(true);
    expect(
      await matchesPluginApproval(
        { ...restored, executionMode: "isolated" },
        hash,
      ),
    ).toBe(false);
    expect(
      await matchesPluginApproval(
        { ...restored, entrySource: "changed" },
        hash,
      ),
    ).toBe(false);
    const persisted = values.get("mamep2026.plugins");
    expect(JSON.stringify(persisted)).not.toContain("entrySource");
    expect(persisted).toMatchObject({ storageVersion: 1, schemaVersion: 7 });
  });

  it("首次 load（无数据）返回空插件存储", async () => {
    const { memento } = makeMemento(undefined);
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const result = await store.load();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        schemaVersion: 7,
        plugins: [],
      });
    }
  });

  it("save 后 load 往返一致（roundtrip）", async () => {
    const { memento } = makeMemento(undefined);
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const data = storeData();
    expect((await store.save(data)).ok).toBe(true);
    const loaded = await store.load();
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.value).toEqual(data);
  });

  it("损坏数据返回结构化错误（category plugin）", async () => {
    const { memento } = makeMemento({ schemaVersion: 1, plugins: "oops" });
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const result = await store.load();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_SCHEMA_INVALID");
      expect(result.error.category).toBe("plugin");
    }
  });

  it("非法数据拒绝写入", async () => {
    const { memento, stored } = makeMemento(undefined);
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const result = await store.save({
      schemaVersion: 1,
      plugins: [{ manifest: { id: "x" }, enabled: true }],
    } as unknown as PluginStoreData);
    expect(result.ok).toBe(false);
    expect(stored.value).toBeUndefined();
  });

  it("写入失败映射为 PLUGIN_STORE_WRITE_FAILED（category plugin）", async () => {
    const memento: KeyValueMemento = {
      get: () => undefined,
      update: async () => {
        throw new Error("write blocked");
      },
    };
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const result = await store.save(storeData());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_WRITE_FAILED");
      expect(result.error.category).toBe("plugin");
    }
  });
});

function executableData(
  source = "\uFEFF// Preserve CRLF.\r\nexport function activate() {}\r\n",
): PluginStoreData {
  return {
    schemaVersion: 7,
    plugins: [
      {
        manifest,
        enabled: false,
        executionMode: "isolated",
        entrySource: source,
      },
    ],
  };
}

function filesWith(
  overrides: Partial<PluginSourceFiles> = {},
): PluginSourceFiles {
  return {
    mkdir: async (path) => {
      await fs.mkdir(path, { recursive: true });
    },
    read: (path) => fs.readFile(path, "utf8"),
    write: (path, source) =>
      fs.writeFile(path, source, { encoding: "utf8", flag: "wx" }),
    rename: (from, to) => fs.rename(from, to),
    remove: (path) => fs.unlink(path),
    ...overrides,
  };
}

function sourcePath(data: PluginStoreData): string {
  const source = data.plugins[0]?.entrySource;
  if (source === undefined) throw new Error("Source fixture missing");
  return join(
    storageRoot,
    "plugin-sources",
    `${createHash("sha256").update(source).digest("hex")}.mjs`,
  );
}

async function directoryFiles(): Promise<string[]> {
  return fs.readdir(join(storageRoot, "plugin-sources"));
}

describe("VSCode plugin source files", () => {
  it("migrates a large legacy record and restores exact bytes after recreation", async () => {
    const data = executableData(
      `\uFEFF// ${"x".repeat(2 * 1024 * 1024)}\r\nexport {};\r\n`,
    );
    const { memento, stored } = makeMemento(data);
    const originalUpdate = memento.update;
    memento.update = async (key, value) => {
      expect(stored.value).toBe(data);
      expect(await fs.readFile(sourcePath(data), "utf8")).toBe(
        data.plugins[0]?.entrySource,
      );
      await originalUpdate(key, value);
    };
    expect(
      await new GlobalStatePluginStore(memento, storageRoot).load(),
    ).toEqual({ ok: true, value: data });
    expect(JSON.stringify(stored.value)).not.toContain("entrySource");
    expect(JSON.stringify(stored.value).length).toBeLessThan(2048);
    expect(
      await new GlobalStatePluginStore(memento, storageRoot).load(),
    ).toEqual({ ok: true, value: data });
    expect(
      (await directoryFiles()).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  it("preserves the existing v6 migration policy before publishing source files", async () => {
    const data = executableData();
    const { memento } = makeMemento({
      ...data,
      schemaVersion: 6,
      plugins: data.plugins.map((plugin) => ({ ...plugin, enabled: true })),
    });
    expect(
      await new GlobalStatePluginStore(memento, storageRoot).load(),
    ).toEqual({ ok: true, value: data });
  });

  for (const stage of [
    "mkdir",
    "write",
    "rename",
    "readback",
    "index",
  ] as const) {
    it(`preserves the legacy record when migration fails at ${stage} and permits retry`, async () => {
      const data = executableData();
      const { memento, stored } = makeMemento(data);
      const denied = async () => {
        throw new Error(`${stage} denied`);
      };
      let reads = 0;
      const files = filesWith(
        stage === "readback"
          ? {
              read: async (path) => {
                reads += 1;
                if (reads > 1) throw new Error("Readback denied");
                return fs.readFile(path, "utf8");
              },
            }
          : stage === "index"
            ? {}
            : { [stage]: denied },
      );
      const originalUpdate = memento.update;
      if (stage === "index") memento.update = denied;
      const store = new GlobalStatePluginStore(memento, storageRoot, files);
      expect(await store.load()).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_WRITE_FAILED", category: "plugin" },
      });
      expect(stored.value).toBe(data);
      memento.update = originalUpdate;
      expect(
        await new GlobalStatePluginStore(memento, storageRoot).load(),
      ).toEqual({ ok: true, value: data });
    });
  }

  it("keeps the previous source and index when replacement or uninstall cannot commit", async () => {
    const old = executableData();
    const { memento, stored } = makeMemento();
    const store = new GlobalStatePluginStore(memento, storageRoot);
    expect((await store.save(old)).ok).toBe(true);
    const index = structuredClone(stored.value);
    memento.update = async () => {
      throw new Error("Index blocked");
    };
    for (const next of [
      executableData("export const changed = true;"),
      { schemaVersion: 7 as const, plugins: [] },
    ]) {
      expect(await store.save(next)).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_WRITE_FAILED" },
      });
      expect(stored.value).toEqual(index);
      expect(
        await new GlobalStatePluginStore(memento, storageRoot).load(),
      ).toEqual({ ok: true, value: old });
    }
  });

  it("retains both source generations when a rejected Memento update changes its cache", async () => {
    const old = executableData();
    const next = executableData("export const changed = true;");
    const { memento, stored } = makeMemento();
    const store = new GlobalStatePluginStore(memento, storageRoot);
    await store.save(old);
    memento.update = async (_key, value) => {
      stored.value = value;
      throw new Error("Disk update failed");
    };
    expect((await store.save(next)).ok).toBe(false);
    expect(await fs.readFile(sourcePath(old), "utf8")).toBe(
      old.plugins[0]?.entrySource,
    );
    expect(await fs.readFile(sourcePath(next), "utf8")).toBe(
      next.plugins[0]?.entrySource,
    );
  });

  for (const entryFile of [
    "../escape.mjs",
    "C:\\escape.mjs",
    "/escape.mjs",
    "a/b.mjs",
    "https://example.com/a.mjs",
    "a".repeat(64) + ".mjs/..",
  ]) {
    it(`rejects the uncontrolled source reference ${entryFile}`, async () => {
      const { memento } = makeMemento({
        ...fileIndex(storeData()),
        plugins: [{ manifest, enabled: false, entryFile }],
      });
      const read = vi.fn();
      expect(
        await new GlobalStatePluginStore(
          memento,
          storageRoot,
          filesWith({ read }),
        ).load(),
      ).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_SCHEMA_INVALID" },
      });
      expect(read).not.toHaveBeenCalled();
    });
  }

  it("rejects unknown index versions, inline sources and unsafe cleanup paths", async () => {
    for (const index of [
      { ...fileIndex(storeData()), storageVersion: 2 },
      fileIndex(executableData()),
      { ...fileIndex(storeData()), obsoleteFiles: ["../outside.mjs"] },
    ]) {
      const { memento, stored } = makeMemento(index);
      const store = new GlobalStatePluginStore(memento, storageRoot);
      expect(await store.load()).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_SCHEMA_INVALID" },
      });
      expect((await store.save(storeData())).ok).toBe(false);
      expect(stored.value).toBe(index);
    }
  });

  for (const corruption of ["missing", "changed"] as const) {
    it(`returns a read error and preserves the index for a ${corruption} source`, async () => {
      const data = executableData();
      const { memento, stored } = makeMemento();
      await new GlobalStatePluginStore(memento, storageRoot).save(data);
      const index = structuredClone(stored.value);
      if (corruption === "missing") await fs.unlink(sourcePath(data));
      else
        await fs.writeFile(sourcePath(data), "export const tampered = true;");
      expect(
        await new GlobalStatePluginStore(memento, storageRoot).load(),
      ).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_READ_FAILED" },
      });
      expect(stored.value).toEqual(index);
    });
  }

  it("reports deferred cleanup without failing a committed uninstall and retries after recreation", async () => {
    const data = executableData();
    const { memento, stored } = makeMemento();
    await new GlobalStatePluginStore(memento, storageRoot).save(data);
    const onIssue = vi.fn();
    const files = filesWith({
      remove: async () => {
        throw new Error("Delete blocked");
      },
    });
    const store = new GlobalStatePluginStore(
      memento,
      storageRoot,
      files,
      onIssue,
    );
    expect(await store.save({ schemaVersion: 7, plugins: [] })).toEqual({
      ok: true,
      value: undefined,
    });
    expect(stored.value).toMatchObject({
      plugins: [],
      obsoleteFiles: [expect.stringMatching(/\.mjs$/)],
    });
    expect(onIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "PLUGIN_STORE_CLEANUP_FAILED",
        severity: "warning",
        retryable: true,
      }),
    );
    expect(await fs.readFile(sourcePath(data), "utf8")).toBe(
      data.plugins[0]?.entrySource,
    );
    expect(
      await new GlobalStatePluginStore(memento, storageRoot).load(),
    ).toEqual({ ok: true, value: { schemaVersion: 7, plugins: [] } });
    expect(await directoryFiles()).toEqual([]);
  });

  it("reuses unchanged sources and removes only unreferenced files after replacement", async () => {
    const data = executableData();
    const { memento } = makeMemento();
    const store = new GlobalStatePluginStore(memento, storageRoot);
    await store.save(data);
    await store.save(data);
    expect(await directoryFiles()).toHaveLength(1);
    const next = executableData("export const replacement = true;");
    expect((await store.save(next)).ok).toBe(true);
    expect(await directoryFiles()).toHaveLength(1);
    expect(await fs.readFile(sourcePath(next), "utf8")).toBe(
      next.plugins[0]?.entrySource,
    );
  });

  it("serializes legacy migration before a queued save and snapshots the caller input", async () => {
    const { memento } = makeMemento(executableData());
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const next = executableData("export const newest = true;");
    const expected = structuredClone(next);
    const migration = store.load();
    const save = store.save(next);
    next.plugins.length = 0;
    const read = store.load();
    expect((await migration).ok).toBe(true);
    expect((await save).ok).toBe(true);
    expect(await read).toEqual({ ok: true, value: expected });
  });
});

it("blocks reads after failed index restoration and recovers after a successful save", async () => {
  const old = executableData();
  const next = executableData("export const newest = true;");
  const { memento, stored } = makeMemento();
  const store = new GlobalStatePluginStore(memento, storageRoot);
  await store.save(old);
  const update = memento.update;
  memento.update = async (_key, value) => {
    stored.value = value;
    throw new Error("Storage unavailable");
  };
  expect(await store.save(next)).toMatchObject({
    ok: false,
    error: { code: "PLUGIN_STORE_WRITE_FAILED" },
  });
  expect(await store.load()).toMatchObject({
    ok: false,
    error: { code: "PLUGIN_STORE_READ_FAILED" },
  });
  expect(await fs.readFile(sourcePath(old), "utf8")).toBe(
    old.plugins[0]?.entrySource,
  );
  expect(await fs.readFile(sourcePath(next), "utf8")).toBe(
    next.plugins[0]?.entrySource,
  );
  memento.update = update;
  expect((await store.save(next)).ok).toBe(true);
  expect(await store.load()).toEqual({ ok: true, value: next });
});

it("does not fail an uninstall when compacting the cleanup index fails", async () => {
  const data = executableData();
  const { memento } = makeMemento();
  await new GlobalStatePluginStore(memento, storageRoot).save(data);
  const update = memento.update;
  let calls = 0;
  memento.update = async (key, value) => {
    calls += 1;
    if (calls === 2) throw new Error("Cleanup index blocked");
    await update(key, value);
  };
  const issue = vi.fn();
  const store = new GlobalStatePluginStore(
    memento,
    storageRoot,
    filesWith(),
    issue,
  );
  expect((await store.save({ schemaVersion: 7, plugins: [] })).ok).toBe(true);
  expect(issue).toHaveBeenCalledWith(
    expect.objectContaining({ code: "PLUGIN_STORE_CLEANUP_FAILED" }),
  );
  expect(await store.load()).toEqual({
    ok: true,
    value: { schemaVersion: 7, plugins: [] },
  });
  expect(await directoryFiles()).toEqual([]);
});

it("retains a shared source while another installed plugin still references it", async () => {
  const data = executableData();
  const original = data.plugins[0];
  if (original === undefined) throw new Error("Plugin fixture missing");
  data.plugins.push({
    ...original,
    manifest: { ...manifest, id: "installed-b" },
  });
  const { memento } = makeMemento();
  const store = new GlobalStatePluginStore(memento, storageRoot);
  expect((await store.save(data)).ok).toBe(true);
  expect(await directoryFiles()).toHaveLength(1);
  data.plugins.shift();
  expect((await store.save(data)).ok).toBe(true);
  expect(await store.load()).toEqual({ ok: true, value: data });
  expect(await directoryFiles()).toHaveLength(1);
});
