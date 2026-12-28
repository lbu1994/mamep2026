import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { packageResources } from "@mamep2026/plugin-ui/build";

export { packageResources };
const BUILD_ENTRIES = [
  ["custom", "src/build.mjs"],
  ["manifest", "manifest.json"],
  ["executable", "src/plugin.ts"],
];

/** Return the first supported build entry for a plugin directory. */
function buildEntryOf(directory) {
  for (const [kind, relativeEntry] of BUILD_ENTRIES) {
    const source = path.join(directory, relativeEntry);
    if (existsSync(source) && lstatSync(source).isFile())
      return { kind, source };
  }
  return null;
}

/** Discover immediate plugin folders plus one grouping level, including ignored plugins. */
export function discoverPluginBuilds(root) {
  const pluginsDirectory = path.resolve(root, "plugins");
  const builds = [];
  for (const entry of readdirSync(pluginsDirectory, {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory() || entry.name === "node_modules") continue;
    const directory = path.join(pluginsDirectory, entry.name);
    const own = buildEntryOf(directory);
    if (own !== null) {
      builds.push({ directory, ...own });
      continue;
    }
    const grouped = [];
    for (const child of readdirSync(directory, { withFileTypes: true })) {
      // `release` is the generated output of a group, not a nested plugin.
      // Treating its manifest as a plugin makes stale output from a moved
      // plugin fail discovery before the actual plugin tree is built.
      if (
        !child.isDirectory() ||
        child.name === "node_modules" ||
        child.name === "release"
      )
        continue;
      const childDirectory = path.join(directory, child.name);
      const childEntry = buildEntryOf(childDirectory);
      if (childEntry !== null)
        grouped.push({
          directory: childDirectory,
          ...childEntry,
          group: entry.name,
        });
    }
    if (grouped.length > 0) builds.push(...grouped);
    else builds.push({ directory, kind: "skip" });
  }
  return builds.sort((left, right) =>
    left.directory.localeCompare(right.directory, "en"),
  );
}

/** Derive the output filename from the manifest without allowing path escapes. */
function pluginIdOf(manifest, directory) {
  const id = manifest?.id;
  if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,79}$/.test(id)) {
    throw new Error(`[build:plugins] ${directory}: invalid manifest ID`);
  }
  if (manifest.apiVersion !== "0.0") {
    throw new Error(`[build:plugins] ${directory}: expected plugin API 0.0`);
  }
  return id;
}

/** Replace only this plugin's generated directory after source validation succeeds. */
function writePackage(root, directory, fileName, distribution) {
  const outputDirectory = path.resolve(directory, "release");
  if (
    path.dirname(outputDirectory) !== directory ||
    (existsSync(outputDirectory) && lstatSync(outputDirectory).isSymbolicLink())
  ) {
    throw new Error(
      `[build:plugins] Unsafe output directory: ${outputDirectory}`,
    );
  }
  rmSync(outputDirectory, { recursive: true, force: true });
  mkdirSync(outputDirectory, { recursive: true });
  const target = path.join(outputDirectory, fileName);
  writeFileSync(target, `${JSON.stringify(distribution, null, 2)}\n`, "utf8");
  console.log(
    `[build:plugins] ${distribution.manifest.id}: ${path.relative(root, target)}`,
  );
}

/** Custom builds own their release format; collect the versioned packages they emit. */
function readReleasedPackages(directory) {
  const releaseDirectory = path.join(directory, "release");
  if (!existsSync(releaseDirectory)) return [];
  return readdirSync(releaseDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) =>
      JSON.parse(readFileSync(path.join(releaseDirectory, entry.name), "utf8")),
    )
    .filter((distribution) => distribution?.format === "mamep-plugin");
}

/** Write one bundle per grouping directory so a group installs as a single file. */
function writeGroupBundles(root, distributions) {
  const pluginsDirectory = path.resolve(root, "plugins");
  const groups = new Map();
  for (const entry of distributions) {
    if (entry.group === undefined) continue;
    const group = groups.get(entry.group) ?? [];
    group.push(entry.distribution);
    groups.set(entry.group, group);
  }
  for (const [groupName, plugins] of [...groups].sort(([left], [right]) =>
    left.localeCompare(right, "en"),
  )) {
    const ids = plugins.map((plugin) => plugin.manifest.id);
    if (new Set(ids).size !== ids.length)
      throw new Error(
        `[build:plugins] ${groupName}: duplicate plugin IDs in bundle`,
      );
    const groupDirectory = path.join(pluginsDirectory, groupName);
    if (
      path.dirname(groupDirectory) !== pluginsDirectory ||
      lstatSync(groupDirectory).isSymbolicLink()
    ) {
      throw new Error(
        `[build:plugins] Unsafe group directory: ${groupDirectory}`,
      );
    }
    const releaseDirectory = path.join(groupDirectory, "release");
    if (
      existsSync(releaseDirectory) &&
      lstatSync(releaseDirectory).isSymbolicLink()
    ) {
      throw new Error(
        `[build:plugins] Unsafe group output directory: ${releaseDirectory}`,
      );
    }
    mkdirSync(releaseDirectory, { recursive: true });
    const target = path.join(releaseDirectory, `${groupName}-plugins.json`);
    const temporary = `${target}.tmp`;
    try {
      writeFileSync(
        temporary,
        `${JSON.stringify(
          {
            format: "mamep-plugin-bundle",
            schemaVersion: 0,
            plugins,
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
      renameSync(temporary, target);
    } finally {
      rmSync(temporary, { force: true });
    }
    console.log(
      `[build:plugins] bundle ${groupName}: ${path.relative(root, target)}`,
    );
  }
}

function deviceResources(manifest, directory) {
  return (manifest.contributes?.deviceDescriptions ?? []).map(({ source }) => {
    const base = realpathSync(directory);
    const file = realpathSync(path.resolve(base, source));
    if (
      path.isAbsolute(source) ||
      !file.startsWith(base + path.sep) ||
      source.split("/").includes("..")
    )
      throw Error("Invalid device resource " + source);
    return {
      path: source,
      type: "json",
      encoding: "utf-8",
      content: readFileSync(file, "utf8"),
    };
  });
}
/** Build each discovered plugin in order; propagate the first build failure. */
export async function buildPlugins(root, validateManifest) {
  const distributions = [];
  for (const { directory, kind, source, group } of discoverPluginBuilds(root)) {
    if (kind === "skip") {
      console.log(
        `[build:plugins] skipped ${path.relative(root, directory)}: no build entry`,
      );
      continue;
    }
    if (kind === "custom") {
      console.log(
        `[build:plugins] custom build: ${path.relative(root, source)}`,
      );
      execFileSync(process.execPath, [source], {
        cwd: directory,
        stdio: "inherit",
      });
      for (const distribution of readReleasedPackages(directory)) {
        validateManifest?.(distribution.manifest);
        distributions.push({ group, distribution });
      }
      continue;
    }
    if (kind === "manifest") {
      const manifest = JSON.parse(readFileSync(source, "utf8"));
      pluginIdOf(manifest, directory);
      validateManifest?.(manifest);
      const devices = deviceResources(manifest, directory);
      const distribution = devices.length
        ? packageResources(manifest, devices)
        : {
            format: "mamep-plugin",
            schemaVersion: 0,
            manifest,
          };
      writePackage(root, directory, "manifest.json", distribution);
      distributions.push({ group, distribution });
      continue;
    }
    const built = await build({
      entryPoints: [source],
      write: false,
      bundle: true,
      format: "esm",
      platform: "neutral",
      target: "es2020",
      legalComments: "none",
      logLevel: "silent",
    });
    const entrySource = built.outputFiles[0].text;
    // Import local build output only; installation still requires a user action.
    const module = await import(
      `data:text/javascript;base64,${Buffer.from(entrySource).toString("base64")}`
    );
    const pluginId = pluginIdOf(module.manifest, directory);
    validateManifest?.(module.manifest);
    const devices = deviceResources(module.manifest, path.dirname(source));
    if (typeof module.activate !== "function" && !devices.length) {
      throw new Error(`[build:plugins] ${directory}: missing activate export`);
    }
    const paths = [...new Set(Object.values(module.manifest.entry ?? {}))];
    const distribution = packageResources(module.manifest, [
      ...devices,
      ...(typeof module.activate !== "function"
        ? []
        : paths.length
          ? paths
          : ["extension.js"]
      ).map((path) => ({
        path,
        type: "javascript",
        encoding: "utf-8",
        content: entrySource,
      })),
    ]);
    writePackage(root, directory, `${pluginId}.json`, distribution);
    distributions.push({ group, distribution });
  }
  writeGroupBundles(root, distributions);
  console.log(
    "[build:plugins] done -> plugins/<directory>/release/ and plugins/<group>/release/<group>-plugins.json",
  );
}
