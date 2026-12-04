/**
 * Helpers for Android plugin E2E tests.
 *
 * Build artifacts come from `plugins/<directory>/release/` via `pnpm build:plugins`.
 * Read the `plugins` key in the `kv` store of IndexedDB `mamep2026`
 * to check persisted installation and removal results.
 *
 * Installation uses the UI file input in `plugin-runtime.spec.ts` so that
 * tests exercise the installation flow before inspecting storage.
 *
 * Run `pnpm build:plugins` first; the root `test:e2e:android` command does this.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";

/** 仓库根目录（本文件位于 tests/e2e-android/helpers/，上跳三级）。 */
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

/** Resolve build output by source directory while preserving the plugin ID. */
export function pluginArtifact(pluginId: string, fileName: string): string {
  const directory =
    pluginId === "builtin-address-adjust" ? "address-adjust" : pluginId;
  return path.resolve(REPO_ROOT, "plugins", directory, "release", fileName);
}

/** 读取插件清单（构建产物，与安装时用户选择的是同一份文件）。 */
export function pluginManifest(pluginId: string): Record<string, unknown> {
  const executable = pluginArtifact(pluginId, `${pluginId}.json`);
  return JSON.parse(
    readFileSync(
      existsSync(executable)
        ? executable
        : pluginArtifact(pluginId, "manifest.json"),
      "utf8",
    ),
  ).manifest as Record<string, unknown>;
}

/** 读取插件存储（断言持久化用；无记录返回 null）。 */
export async function readPluginStore(page: Page): Promise<unknown> {
  return await page.evaluate(async () => {
    return await new Promise<unknown>((resolve) => {
      const request = indexedDB.open("mamep2026", 1);
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("kv", "readonly");
        const get = tx.objectStore("kv").get("plugins-v0");
        get.onsuccess = () => resolve(get.result ?? null);
        get.onerror = () => resolve(null);
      };
    });
  });
}
