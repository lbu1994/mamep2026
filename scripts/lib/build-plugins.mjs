import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/** Discover immediate plugin folders, including locally ignored plugins. */
export function discoverPluginBuilds(root) {
  const pluginsDirectory = path.resolve(root, "plugins");
  return readdirSync(pluginsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
    .sort((left, right) => left.name.localeCompare(right.name, "en"))
    .map((entry) => {
      const directory = path.join(pluginsDirectory, entry.name);
      // Some declarative plugins also keep a TypeScript development entry.
      for (const [kind, relativeEntry] of [
        ["custom", "src/build.mjs"],
        ["manifest", "manifest.json"],
        ["executable", "src/plugin.ts"],
      ]) {
        const source = path.join(directory, relativeEntry);
        if (existsSync(source) && lstatSync(source).isFile())
          return { directory, kind, source };
      }
      return { directory, kind: "skip" };
    });
}

/** Derive the output filename from the manifest without allowing path escapes. */
function pluginIdOf(manifest, directory) {
  const id = manifest?.id;
  if (
    typeof id !== "string" ||
    id.trim() !== id ||
    id.length === 0 ||
    /[<>:"/\\|?*\x00-\x1f]/.test(id) ||
    /[. ]$/.test(id)
  ) {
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

/** Build each discovered plugin in order; propagate the first build failure. */
export async function buildPlugins(root) {
  for (const { directory, kind, source } of discoverPluginBuilds(root)) {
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
      continue;
    }
    if (kind === "manifest") {
      const manifest = JSON.parse(readFileSync(source, "utf8"));
      pluginIdOf(manifest, directory);
      writePackage(root, directory, "manifest.json", {
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest,
      });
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
    if (typeof module.activate !== "function") {
      throw new Error(`[build:plugins] ${directory}: missing activate export`);
    }
    writePackage(root, directory, `${pluginId}.json`, {
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest: module.manifest,
      entrySource,
      integrity: {
        algorithm: "SHA-256",
        encoding: "utf-8",
        digest: createHash("sha256").update(entrySource, "utf8").digest("hex"),
      },
    });
  }
  console.log("[build:plugins] done -> plugins/<directory>/release/");
}
