/** Build manually installed JSON packages with SHA-256 source integrity. */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_ROOT = path.resolve(ROOT, "release/plugins");

/** Bundle executable sources and wrap their manifests and integrity metadata. */
const EXECUTABLE_PLUGINS = [
  { dir: "crc-calculator", pluginId: "crc-calculator" },
  { dir: "address-adjust", pluginId: "builtin-address-adjust" },
  { dir: "custom-function-code", pluginId: "custom-function-code" },
  {
    dir: "yaskawa-memobus-67h-010dh-010eh",
    pluginId: "yaskawa-memobus-67h-010dh-010eh",
  },
];

/** Wrap declarative manifests without source or integrity fields. */
const MANIFEST_ONLY_PLUGINS = [
  { dir: "example-panel", pluginId: "example-panel" },
  { dir: "example-theme", pluginId: "example-theme" },
  { dir: "schneider-green-theme", pluginId: "schneider-green-theme" },
  { dir: "technopro-blue-theme", pluginId: "technopro-blue-theme" },
  { dir: "yaskawa-blue-theme", pluginId: "yaskawa-blue-theme" },
];

async function buildExecutablePlugin({ dir, pluginId }) {
  const outDir = path.join(OUT_ROOT, pluginId);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const bundleFile = path.join(outDir, `${pluginId}.json`);
  const entry = path.resolve(ROOT, "plugins", dir, "src", "plugin.ts");

  const built = await build({
    entryPoints: [entry],
    write: false,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2020",
    legalComments: "none",
    logLevel: "silent",
  });

  const entrySource = built.outputFiles[0].text;
  // Import only repository-owned build output to inspect its exports.
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(entrySource).toString("base64")}`
  );
  if (mod.manifest?.id !== pluginId || typeof mod.activate !== "function") {
    throw new Error(
      `[build:plugins] ${dir}: invalid manifest ID or missing activate export`,
    );
  }
  writeFileSync(
    bundleFile,
    `${JSON.stringify(
      {
        format: "mamep-plugin",
        schemaVersion: 1,
        manifest: mod.manifest,
        entrySource,
        integrity: {
          algorithm: "SHA-256",
          encoding: "utf-8",
          digest: createHash("sha256")
            .update(entrySource, "utf8")
            .digest("hex"),
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  console.log(
    `[build:plugins] ${pluginId}: ${path.relative(ROOT, bundleFile)}`,
  );
}

function buildManifestOnlyPlugin({ dir, pluginId }) {
  const outDir = path.join(OUT_ROOT, pluginId);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const target = path.join(outDir, "manifest.json");
  const manifest = JSON.parse(
    readFileSync(path.resolve(ROOT, "plugins", dir, "manifest.json"), "utf8"),
  );
  writeFileSync(
    target,
    `${JSON.stringify({ format: "mamep-plugin", schemaVersion: 1, manifest }, null, 2)}\n`,
    "utf8",
  );
  console.log(`[build:plugins] ${pluginId}: ${path.relative(ROOT, target)}`);
}

mkdirSync(OUT_ROOT, { recursive: true });
for (const plugin of EXECUTABLE_PLUGINS) {
  await buildExecutablePlugin(plugin);
}
for (const plugin of MANIFEST_ONLY_PLUGINS) {
  buildManifestOnlyPlugin(plugin);
}
console.log(`[build:plugins] done -> ${path.relative(ROOT, OUT_ROOT)}`);
