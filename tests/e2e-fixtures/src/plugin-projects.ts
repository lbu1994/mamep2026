import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Build artifacts and sources are not plugin directories of their own. */
const NON_PLUGIN_DIRECTORIES = new Set([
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

/** Discover plugins directly under `plugins/` plus one grouping level. */
function pluginDirectories(pluginsDirectory: string): string[] {
  const directories: string[] = [];
  for (const entry of readdirSync(pluginsDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory() || NON_PLUGIN_DIRECTORIES.has(entry.name)) continue;
    const directory = path.join(pluginsDirectory, entry.name);
    directories.push(directory);
    for (const child of readdirSync(directory, { withFileTypes: true })) {
      if (!child.isDirectory() || NON_PLUGIN_DIRECTORIES.has(child.name)) continue;
      directories.push(path.join(directory, child.name));
    }
  }
  return directories;
}

export function discoverPluginProjects(
  platform: string,
  configDirectory: string,
) {
  const root = path.resolve(configDirectory, "../../plugins");
  return pluginDirectories(root)
    .map((directory) => ({
      name: path.basename(directory),
      testDir: path.join(directory, "tests", "e2e", platform),
      testMatch: "**/*.spec.ts",
    }))
    .filter(
      ({ testDir }) => existsSync(testDir) && statSync(testDir).isDirectory(),
    );
}

/** Locate an installed distribution using its manifest identity, independent of directory name. */
export function findPluginArtifact(
  root: string,
  pluginId: string,
  fileNames: string | readonly string[],
): string {
  const names = typeof fileNames === "string" ? [fileNames] : fileNames;
  for (const directory of pluginDirectories(path.join(root, "plugins"))) {
    for (const fileName of names) {
      const candidate = path.join(directory, "release", fileName);
      if (!existsSync(candidate)) continue;
      const record = JSON.parse(readFileSync(candidate, "utf8"));
      if ((record.manifest ?? record).id === pluginId) return candidate;
    }
  }
  throw new Error(`Missing plugin distribution: ${pluginId} / ${names.join(", ")}`);
}
