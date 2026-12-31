import { extensionResources, packageContent } from "@mamep2026/plugin-api/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GlobalStatePluginStore,
  type KeyValueMemento,
  type PluginSourceFiles,
} from "./plugin-store";
import type { PluginManifest, PluginStoreData } from "@mamep2026/plugin-api/host";
import {
  createPluginApproval,
  createPluginIntegrity,
  matchesPluginApproval,
} from "@mamep2026/plugin-api/host";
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

it("reads simulation plugins without cleaning normal storage", async () => {
  const { memento } = makeMemento(fileIndex(storeData()));
  const old = join(storageRoot, "plugin-sources");
  await fs.mkdir(old);
  const marker = join(old, "old.mjs");
  await fs.writeFile(marker, "preserve");
  const store = new GlobalStatePluginStore(memento, storageRoot, undefined, undefined, "0.38.3");
  expect(await store.load(true)).toEqual({ ok: true, value: storeData() });
  expect(await fs.readFile(marker, "utf8")).toBe("preserve");
});

function fileIndex(data: PluginStoreData) {
  return { storageVersion: 0, ...data, obsoleteFiles: [] };
}

const manifest: PluginManifest = {
  id: "installed-a",
  name: "Installed A",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "A user-installed plugin",
  requiredCapabilities: [],
  platform: { web: true, node: false },
  permissions: [],
  contributes: { panels: [] },
};

function storeData(): PluginStoreData {
  return { schemaVersion: 0, plugins: [{ manifest, enabled: true }] };
}

function makeMemento(initial?: unknown): {
  memento: KeyValueMemento;
  stored: { value: unknown };
} {
  const stored: { value: unknown } = { value: initial };
  return {
    memento: {
      get: <T>(key: string): T | undefined =>
        key === "mamep2026.plugins.v0" ? (stored.value as T) : undefined,
      update: async (key: string, value: unknown) => {
        if (key === "mamep2026.plugins.v0") stored.value = value;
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
          get: <T>(key: string) =>
            key === "mamep2026.plugins.v0"
              ? (value as T | undefined)
              : undefined,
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
      const first = store.save({ schemaVersion: 0, plugins: [] });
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
    plugin.resources = extensionResources("export function activate() {}");
    plugin.executionMode = "same-process";
    plugin.manifest = {
      ...plugin.manifest,
      executionRequirements: { version: 0, requiredExecution: "same-process" },
    };
    plugin.integrity = await createPluginIntegrity(
      packageContent(plugin.manifest, plugin.resources),
      hash,
    );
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
    expect([...values.keys()]).toEqual(["mamep2026.plugins.v0"]);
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
        { ...restored, resources: extensionResources("changed") },
        hash,
      ),
    ).toBe(false);
    const persisted = values.get("mamep2026.plugins.v0");
    expect(JSON.stringify(persisted)).not.toContain('"resources":');
    expect(persisted).toMatchObject({ storageVersion: 0, schemaVersion: 0 });
  });

  it.each(["0.20.0", "1.0.0"])(
    "handles old indexes and sources at %s",
    async (version) => {
      const keys = new Map<string, unknown>();
      const memento: KeyValueMemento = {
        get: <T>(key: string) => keys.get(key) as T | undefined,
        update: async (key, value) => {
          keys.set(key, value);
        },
      };
      const directory = join(storageRoot, "plugin-sources");
      const file = join(directory, `${createHash("sha256").update("original source").digest("hex")}.mjs`);
      for (const schemaVersion of [1, 2, 3, 4, 5, 6, 7]) {
        const old = { schemaVersion, plugins: [], storageVersion: 0 };
        keys.set("mamep2026.plugins", old);
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(file, "original source");
        const store = () =>
          new GlobalStatePluginStore(
            memento,
            storageRoot,
            undefined,
            undefined,
            version,
          );
        expect((await store().load()).ok).toBe(true);
        expect((await store().save(storeData())).ok).toBe(true);
        expect(await store().load()).toEqual({ ok: true, value: storeData() });
        expect(keys.get("mamep2026.plugins")).toEqual(
          version === "1.0.0" ? old : undefined,
        );
        if (version === "1.0.0")
          expect(await fs.readFile(file, "utf8")).toBe("original source");
        else
          await expect(fs.stat(file)).rejects.toMatchObject({ code: "ENOENT" });
      }
    },
  );

  it("首次 load（无数据）返回空插件存储", async () => {
    const { memento } = makeMemento(undefined);
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const result = await store.load();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        schemaVersion: 0,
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
    const { memento } = makeMemento({ schemaVersion: 0, plugins: "oops" });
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
      schemaVersion: 0,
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
    schemaVersion: 0,
    plugins: [
      {
        manifest,
        enabled: false,
        executionMode: "isolated",
        resources: extensionResources(source),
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
  const source = JSON.stringify(data.plugins[0]?.resources);
  if (source === undefined) throw new Error("Source fixture missing");
  return join(
    storageRoot,
    "plugin-sources-v0",
    `${createHash("sha256").update(source).digest("hex")}.resources.json`,
  );
}

async function directoryFiles(): Promise<string[]> {
  return fs.readdir(join(storageRoot, "plugin-sources-v0"));
}

describe("VSCode plugin source files", () => {
  it("stores a large source separately and restores exact bytes after restart", async () => {
    const data = executableData("x".repeat(2 * 1024 * 1024));
    const { memento, stored } = makeMemento();
    expect(
      (await new GlobalStatePluginStore(memento, storageRoot).save(data)).ok,
    ).toBe(true);
    expect(JSON.stringify(stored.value)).not.toContain('"resources":');
    expect(
      await new GlobalStatePluginStore(memento, storageRoot).load(),
    ).toEqual({ ok: true, value: data });
  });

  it("rejects an inline snapshot in the current namespace", async () => {
    const data = executableData();
    const { memento, stored } = makeMemento(data);
    expect(
      await new GlobalStatePluginStore(memento, storageRoot).load(),
    ).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_STORE_SCHEMA_INVALID" },
    });
    expect(stored.value).toEqual(data);
  });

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
      { schemaVersion: 0 as const, plugins: [] },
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
      JSON.stringify(old.plugins[0]?.resources),
    );
    expect(await fs.readFile(sourcePath(next), "utf8")).toBe(
      JSON.stringify(next.plugins[0]?.resources),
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
    expect(await store.save({ schemaVersion: 0, plugins: [] })).toEqual({
      ok: true,
      value: undefined,
    });
    expect(stored.value).toMatchObject({
      plugins: [],
      obsoleteFiles: [expect.stringMatching(/\.resources\.json$/)],
    });
    expect(onIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "PLUGIN_STORE_CLEANUP_FAILED",
        severity: "warning",
        retryable: true,
      }),
    );
    expect(await fs.readFile(sourcePath(data), "utf8")).toBe(
      JSON.stringify(data.plugins[0]?.resources),
    );
    expect(
      await new GlobalStatePluginStore(memento, storageRoot).load(),
    ).toEqual({ ok: true, value: { schemaVersion: 0, plugins: [] } });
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
      JSON.stringify(next.plugins[0]?.resources),
    );
  });

  it("serializes the initial read before a queued save and snapshots the caller input", async () => {
    const { memento } = makeMemento();
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const next = executableData("export const newest = true;");
    const expected = structuredClone(next);
    const initialRead = store.load();
    const save = store.save(next);
    next.plugins.length = 0;
    const read = store.load();
    expect((await initialRead).ok).toBe(true);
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
    JSON.stringify(old.plugins[0]?.resources),
  );
  expect(await fs.readFile(sourcePath(next), "utf8")).toBe(
    JSON.stringify(next.plugins[0]?.resources),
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
  expect((await store.save({ schemaVersion: 0, plugins: [] })).ok).toBe(true);
  expect(issue).toHaveBeenCalledWith(
    expect.objectContaining({ code: "PLUGIN_STORE_CLEANUP_FAILED" }),
  );
  expect(await store.load()).toEqual({
    ok: true,
    value: { schemaVersion: 0, plugins: [] },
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

describe("GlobalStatePluginStore 恢复（清理不受支持的插件）", () => {
  function mixedIndex() {
    return {
      storageVersion: 0,
      schemaVersion: 0,
      plugins: [
        { manifest, enabled: true },
        {
          manifest: { ...manifest, id: "old-api", apiVersion: "9.9" },
          enabled: true,
        },
      ],
      obsoleteFiles: [],
    };
  }

  it("诊断并只删除无法解析的记录", async () => {
    const { memento, stored } = makeMemento(mixedIndex());
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const inspected = await store.inspectUnsupported();
    expect(inspected.ok).toBe(true);
    if (inspected.ok) {
      expect(inspected.value).toMatchObject([
        {
          pluginId: "old-api",
          index: 1,
          errorCode: "PLUGIN_VERSION_INCOMPATIBLE",
        },
      ]);
    }
    expect(stored.value).toEqual(mixedIndex());

    expect(await store.cleanupUnsupported()).toEqual({
      ok: true,
      value: { removed: 1 },
    });
    expect(stored.value).toEqual({
      storageVersion: 0,
      schemaVersion: 0,
      plugins: [{ manifest, enabled: true }],
      obsoleteFiles: [],
    });
    expect(await store.load()).toEqual({ ok: true, value: storeData() });
  });

  it("源文件缺失的记录按不可用项清理并移除孤儿文件", async () => {
    const missingFile = "a".repeat(64) + ".resources.json";
    const index = {
      storageVersion: 0,
      schemaVersion: 0,
      plugins: [{ manifest, enabled: false, entryFile: missingFile }],
      obsoleteFiles: [],
    };
    const { memento, stored } = makeMemento(index);
    const store = new GlobalStatePluginStore(memento, storageRoot);
    const inspected = await store.inspectUnsupported();
    expect(inspected.ok).toBe(true);
    if (inspected.ok) {
      expect(inspected.value).toEqual([
        {
          pluginId: manifest.id,
          index: 0,
          errorCode: "PLUGIN_STORE_READ_FAILED",
          message: "Plugin source file is missing",
        },
      ]);
    }
    expect(await store.cleanupUnsupported()).toEqual({
      ok: true,
      value: { removed: 1 },
    });
    expect(stored.value).toEqual({
      storageVersion: 0,
      schemaVersion: 0,
      plugins: [],
      obsoleteFiles: [],
    });
  });

  it("索引版本不支持时诊断与清理均失败", async () => {
    const { memento } = makeMemento({
      storageVersion: 1,
      schemaVersion: 0,
      plugins: [],
      obsoleteFiles: [],
    });
    const store = new GlobalStatePluginStore(memento, storageRoot);
    for (const result of [
      await store.inspectUnsupported(),
      await store.cleanupUnsupported(),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_SCHEMA_INVALID" },
      });
    }
  });

  it("索引更新失败时回滚并进入恢复阻塞", async () => {
    const index = mixedIndex();
    const { memento, stored } = makeMemento(index);
    memento.update = async () => {
      throw new Error("Storage blocked");
    };
    const store = new GlobalStatePluginStore(memento, storageRoot);
    expect(await store.cleanupUnsupported()).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_STORE_WRITE_FAILED" },
    });
    expect(stored.value).toBe(index);
    expect(await store.load()).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_STORE_READ_FAILED" },
    });
  });
});
