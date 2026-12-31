/**
 * PluginFileStore 单测。
 * 注入临时目录（os.tmpdir + mkdtemp），覆盖：roundtrip、原子替换与 .bak 轮转、损坏恢复
 * （自愈写回）、双坏错误、无文件空存储、非法数据拒绝落盘、错误映射（category plugin）。
 */
import { extensionResources, packageContent } from "@mamep2026/plugin-api/host";
import { afterEach, describe, expect, it } from "vitest";
import {
  createEmptyPluginStoreData,
  createPluginApproval,
  createPluginIntegrity,
  matchesPluginApproval,
} from "@mamep2026/plugin-api/host";
import { createHash } from "node:crypto";
import type { PluginManifest, PluginStoreData } from "@mamep2026/plugin-api/host";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PluginFileStore } from "./plugin-file-store";

const MAIN_FILE = "plugins-v0.json";
const BACKUP_FILE = "plugins-v0.json.bak";

const manifest: PluginManifest = {
  id: "installed-a",
  name: "Installed A",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "A user-installed plugin",
  requiredCapabilities: [],
  platform: { web: true, node: false },
  permissions: ["ui-contribution"],
  contributes: { panels: [] },
};

function storeData(name: string): PluginStoreData {
  return {
    schemaVersion: 0,
    plugins: [{ manifest: { ...manifest, id: name, name }, enabled: true }],
  };
}

let dirs: string[] = [];

async function makeRepo(): Promise<{ repo: PluginFileStore; dir: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), "mamep-plugin-store-"));
  dirs.push(dir);
  return { repo: new PluginFileStore(dir), dir };
}

async function readIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

afterEach(async () => {
  await Promise.all(
    dirs.map((dir) => rm(dir, { recursive: true, force: true })),
  );
  dirs = [];
});

describe("PluginFileStore", () => {
  it("retains content-bound consent through file restart and backup recovery", async () => {
    const hash = async (content: string) =>
      createHash("sha256").update(content).digest("hex");
    const { repo, dir } = await makeRepo();
    const data = storeData("installed-a");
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
    expect((await repo.save(data)).ok).toBe(true);
    expect((await repo.save(data)).ok).toBe(true);
    expect(await new PluginFileStore(dir).load()).toEqual({
      ok: true,
      value: data,
    });
    await writeFile(path.join(dir, MAIN_FILE), "broken", "utf8");
    expect((await new PluginFileStore(dir).load(true)).ok).toBe(false);
    expect(await readFile(path.join(dir, MAIN_FILE), "utf8")).toBe("broken");
    const recovered = await new PluginFileStore(dir).load();
    expect(recovered).toEqual({ ok: true, value: data });
    if (!recovered.ok || recovered.value.plugins[0] === undefined)
      throw new Error("Backup plugin missing");
    const restored = recovered.value.plugins[0];
    expect(await matchesPluginApproval(restored, hash)).toBe(true);
    expect(
      await matchesPluginApproval(
        { ...restored, resources: extensionResources("changed") },
        hash,
      ),
    ).toBe(false);
    expect(
      await matchesPluginApproval(
        { ...restored, executionMode: "isolated" },
        hash,
      ),
    ).toBe(false);
  });

  it.each(["0.20.0", "1.0.0"].flatMap(version =>
    [1, 2, 3, 4, 5, 6, 7].map(schemaVersion => ({ version, schemaVersion })),
  ))(
    "handles schema $schemaVersion historical bytes at $version",
    async ({ version, schemaVersion }) => {
      const { dir } = await makeRepo();
      const source = JSON.stringify(
        { schemaVersion, plugins: [{ entrySource: "old" }] },
        null,
        2,
      );
      const files = ["plugins.json", "plugins.json.bak"].map((name) =>
        path.join(dir, name),
      );
      for (const file of files) await writeFile(file, source);
      const repo = new PluginFileStore(dir, version);
      expect((await repo.load()).ok).toBe(true);
      const data = storeData("current");
      expect((await repo.save(data)).ok).toBe(true);
      expect(await new PluginFileStore(dir, version).load()).toEqual({
        ok: true,
        value: data,
      });
      for (const file of files)
        expect(await readIfExists(file)).toBe(
          version === "1.0.0" ? source : null,
        );
    },
  );

  it.each([MAIN_FILE, BACKUP_FILE])(
    "keeps unsupported records in the v0 namespace intact: %s",
    async (file) => {
      const { dir, repo } = await makeRepo();
      const data = storeData("current");
      await repo.save(data);
      await repo.save(data);
      const original = '{ "schemaVersion": 7, "plugins": [] }';
      await writeFile(path.join(dir, file), original);
      for (const result of [await repo.load(), await repo.save(data)]) {
        expect(result).toMatchObject({
          ok: false,
          error: { code: "PLUGIN_STORE_VERSION_UNSUPPORTED" },
        });
      }
      for (const name of [MAIN_FILE, BACKUP_FILE]) {
        expect(await readFile(path.join(dir, name), "utf8")).toBe(
          name === file ? original : JSON.stringify(data),
        );
      }
    },
  );

  it("首次 load（无文件）返回空插件存储", async () => {
    const { repo } = await makeRepo();
    const result = await repo.load();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(createEmptyPluginStoreData());
    }
  });

  it("save 后 load 往返一致（roundtrip）", async () => {
    const { repo, dir } = await makeRepo();
    const data = storeData("installed-a");
    const saved = await repo.save(data);
    expect(saved.ok).toBe(true);
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.value).toEqual(data);
    }
    const content = await readIfExists(path.join(dir, MAIN_FILE));
    expect(content).toBe(JSON.stringify(data));
  });

  it("第二次 save 轮转生成 .bak（内容=上一次主文件）", async () => {
    const { repo, dir } = await makeRepo();
    const d1 = storeData("first");
    const d2 = storeData("second");
    await repo.save(d1);
    await repo.save(d2);
    const mainContent = await readIfExists(path.join(dir, MAIN_FILE));
    const backupContent = await readIfExists(path.join(dir, BACKUP_FILE));
    expect(mainContent).toBe(JSON.stringify(d2));
    expect(backupContent).toBe(JSON.stringify(d1));
  });

  it("主文件损坏时从备份恢复并自愈写回", async () => {
    const { repo, dir } = await makeRepo();
    const d1 = storeData("first");
    const d2 = storeData("second");
    await repo.save(d1);
    // 第二次 save 轮转出 .bak（内容 = d1）。
    await repo.save(d2);
    // 主文件写入非法内容（模拟损坏）。
    await writeFile(path.join(dir, MAIN_FILE), "{ not-json", "utf8");

    const result = await repo.load();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(d1);
    }
    // 自愈：主文件被备份内容覆盖。
    const mainContent = await readIfExists(path.join(dir, MAIN_FILE));
    expect(mainContent).toBe(JSON.stringify(d1));
  });

  it("主文件与备份皆损坏时返回结构化错误（category plugin）", async () => {
    const { repo, dir } = await makeRepo();
    const data = storeData("installed-a");
    await repo.save(data);
    await writeFile(path.join(dir, MAIN_FILE), "{ not-json", "utf8");
    await writeFile(path.join(dir, BACKUP_FILE), "not-json-either", "utf8");

    const result = await repo.load();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_SCHEMA_INVALID");
      expect(result.error.category).toBe("plugin");
    }
  });

  it("非法数据（schema 不合法）拒绝落盘", async () => {
    const { repo } = await makeRepo();
    const result = await repo.save({
      schemaVersion: 0,
      plugins: [{ manifest: { id: "x" }, enabled: true }],
    } as unknown as PluginStoreData);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_SCHEMA_INVALID");
    }
  });

  it("IO 失败映射为 PLUGIN_STORE_WRITE_FAILED（category plugin）", async () => {
    // 目录不存在（父目录被删）→ writeAtomic 抛错 → 映射为写入失败。
    const dir = await mkdtemp(path.join(tmpdir(), "mamep-plugin-store-"));
    dirs.push(dir);
    const repo = new PluginFileStore(path.join(dir, "missing-sub"));
    const result = await repo.save(storeData("installed-a"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PLUGIN_STORE_WRITE_FAILED");
      expect(result.error.category).toBe("plugin");
    }
  });

  it("诊断并按记录清理，主文件与备份都写回干净数据", async () => {
    const { dir } = await makeRepo();
    const clean = storeData("keep");
    const mixed = {
      schemaVersion: 0,
      plugins: [
        ...clean.plugins,
        {
          manifest: { ...manifest, id: "old-api", apiVersion: "9.9" },
          enabled: true,
        },
      ],
    };
    await writeFile(path.join(dir, MAIN_FILE), JSON.stringify(mixed), "utf8");
    await writeFile(path.join(dir, BACKUP_FILE), "not-json", "utf8");
    const repo = new PluginFileStore(dir);

    const inspected = await repo.inspectUnsupported();
    expect(inspected.ok).toBe(true);
    if (inspected.ok) {
      expect(inspected.value).toMatchObject([
        { pluginId: "old-api", index: 1, errorCode: "PLUGIN_VERSION_INCOMPATIBLE" },
      ]);
    }
    expect(await repo.cleanupUnsupported()).toEqual({
      ok: true,
      value: { removed: 1 },
    });
    expect(await new PluginFileStore(dir).load()).toEqual({
      ok: true,
      value: clean,
    });
    const mainContent = await readIfExists(path.join(dir, MAIN_FILE));
    const backupContent = await readIfExists(path.join(dir, BACKUP_FILE));
    expect(mainContent).toBe(JSON.stringify(clean));
    expect(backupContent).toBe(JSON.stringify(clean));
  });

  it("主文件坏而备份可用时不误报不可用记录", async () => {
    const { repo, dir } = await makeRepo();
    const data = storeData("installed-a");
    await repo.save(data);
    await repo.save(data);
    await writeFile(path.join(dir, MAIN_FILE), "{ not-json", "utf8");

    expect(await repo.inspectUnsupported()).toEqual({ ok: true, value: [] });
    expect(await repo.cleanupUnsupported()).toEqual({
      ok: true,
      value: { removed: 0 },
    });
  });

  it("存储版本不支持时诊断与清理均失败", async () => {
    const { dir } = await makeRepo();
    const unsupported = JSON.stringify({ schemaVersion: 1, plugins: [] });
    await writeFile(path.join(dir, MAIN_FILE), unsupported, "utf8");
    await writeFile(path.join(dir, BACKUP_FILE), unsupported, "utf8");
    const repo = new PluginFileStore(dir);

    for (const result of [
      await repo.inspectUnsupported(),
      await repo.cleanupUnsupported(),
    ]) {
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.error.code).toBe("PLUGIN_STORE_VERSION_UNSUPPORTED");
    }
  });

  it("无文件时诊断与清理为 no-op", async () => {
    const { repo } = await makeRepo();
    expect(await repo.inspectUnsupported()).toEqual({ ok: true, value: [] });
    expect(await repo.cleanupUnsupported()).toEqual({
      ok: true,
      value: { removed: 0 },
    });
  });
});
