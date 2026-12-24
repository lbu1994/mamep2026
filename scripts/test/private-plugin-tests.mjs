// 私有插件（没有根 package.json、不在 pnpm workspace 中）的测试编排。
// 用法：node scripts/test/private-plugin-tests.mjs
//   - 动态扫描 plugins/ 直接子目录与一层分组子目录，不维护插件名单。
//   - 以插件目录为 cwd，使用共享 plugins/vitest.config.ts 运行 src 与 tests/integration 测试。
//   - 找不到私有插件测试时直接通过（新克隆仓库通常不含私有插件）。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const SHARED_CONFIG = path.join(ROOT, "plugins", "vitest.config.ts");
const VITEST_ENTRY = path.join(ROOT, "node_modules", "vitest", "vitest.mjs");
const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "release",
  "src",
  "tests",
  "docs",
  "slave",
  "test-results",
  "coverage",
  "playwright-report",
]);

function containsTestFiles(directory) {
  if (!existsSync(directory)) return false;
  return readdirSync(directory, { recursive: true, withFileTypes: true }).some(
    (entry) => entry.isFile() && entry.name.endsWith(".test.ts"),
  );
}

function hasPluginTests(directory) {
  return (
    containsTestFiles(path.join(directory, "src")) ||
    containsTestFiles(path.join(directory, "tests", "integration"))
  );
}

function isPrivatePlugin(directory) {
  return (
    !existsSync(path.join(directory, "package.json")) &&
    hasPluginTests(directory)
  );
}

/** Discover non-workspace plugin directories that carry Vitest files. */
export function discoverPrivatePluginDirectories(root) {
  const pluginsDirectory = path.resolve(root, "plugins");
  const directories = [];
  for (const entry of readdirSync(pluginsDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIPPED_DIRECTORIES.has(entry.name)) continue;
    const directory = path.join(pluginsDirectory, entry.name);
    if (isPrivatePlugin(directory)) directories.push(directory);
    for (const child of readdirSync(directory, { withFileTypes: true })) {
      if (!child.isDirectory() || SKIPPED_DIRECTORIES.has(child.name)) continue;
      const childDirectory = path.join(directory, child.name);
      if (isPrivatePlugin(childDirectory)) directories.push(childDirectory);
    }
  }
  return directories.sort((left, right) => left.localeCompare(right, "en"));
}

function main() {
  const directories = discoverPrivatePluginDirectories(ROOT);
  if (directories.length === 0) {
    console.log("[test:plugins:private] 未发现私有插件测试，跳过");
    return;
  }
  for (const directory of directories) {
    const relative = path.relative(ROOT, directory);
    console.log(`\n===== [test:plugins:private] ${relative} =====`);
    const result = spawnSync(
      process.execPath,
      [
        VITEST_ENTRY,
        "run",
        "--config",
        path.relative(directory, SHARED_CONFIG),
      ],
      { cwd: directory, stdio: "inherit" },
    );
    if (result.error) {
      console.error(
        `[test:plugins:private] 启动失败 ${relative}: ${result.error.message}`,
      );
      process.exit(1);
    }
    if (result.status !== 0) {
      console.error(`[test:plugins:private] 失败: ${relative}`);
      process.exit(result.status ?? 1);
    }
  }
  console.log(
    `\n[test:plugins:private] 全部通过：${directories.length} 个私有插件`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
