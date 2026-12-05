import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export function discoverPluginProjects(
  platform: string,
  configDirectory: string,
) {
  const root = path.resolve(configDirectory, "../../plugins");
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
    .map(({ name }) => ({
      name,
      testDir: path.join(root, name, "tests", "e2e", platform),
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
  const plugins = path.join(root, "plugins");
  for (const entry of readdirSync(plugins, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const fileName of names) {
      const candidate = path.join(plugins, entry.name, "release", fileName);
      if (!existsSync(candidate)) continue;
      const record = JSON.parse(readFileSync(candidate, "utf8"));
      if ((record.manifest ?? record).id === pluginId) return candidate;
    }
  }
  throw new Error(`Missing plugin distribution: ${pluginId} / ${names.join(", ")}`);
}
