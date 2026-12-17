import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageResources } from "./package-resources.mjs";

export { packageResources };

const root = fileURLToPath(new URL("../../../", import.meta.url));
const resolve = createRequire(
  path.join(root, "packages/plugin-ui/package.json"),
).resolve;
async function load(options) {
  const output = await build(options);
  return import(
    "data:text/javascript;base64," +
      Buffer.from(output.outputFiles[0].contents).toString("base64")
  );
}
export async function buildPage(
  directory,
  { alias = {}, assets = [], filename } = {},
) {
  const src = path.join(directory, "src");
  const config = {
    absWorkingDir: directory,
    write: false,
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2022",
    minify: true,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    nodePaths: [path.join(root, "packages/plugin-ui/node_modules")],
    alias: {
      "@mamep2026/plugin-ui/worker": resolve("@mamep2026/plugin-ui/worker"),
      "@mamep2026/plugin-ui": resolve("@mamep2026/plugin-ui"),
      ...alias,
    },
  };
  const bundle = (contents) => ({
    ...config,
    stdin: { contents, resolveDir: src },
    outdir: "out",
  });
  const { manifest } = await load(bundle('export {manifest} from "./plugin";'));
  const resources = [];
  async function compile(name, contents) {
    const output = await build(bundle(contents));
    for (const item of output.outputFiles) {
      const css = item.path.endsWith(".css");
      resources.push({
        path: name + (css ? ".css" : ".js"),
        type: css ? "css" : "javascript",
        encoding: "utf-8",
        content: item.text,
      });
    }
  }
  await compile(
    "page",
    'import {mount} from "./page";import {startPage} from "@mamep2026/plugin-sdk";export function start(root,port,initial){return startPage(mount,root,port,initial)}',
  );
  for (const { id, entry } of manifest.workers ?? []) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !entry.endsWith(".js"))
      throw new Error("Expected a worker module name and a .js resource path.");
    await compile(entry.slice(0, -3), 'import "./' + id + '";');
  }
  resources.push(...assets);
  const distribution = packageResources(manifest, resources);
  const { pluginPackageSchema, verifyPluginIntegrity } = await load({
    ...config,
    entryPoints: [resolve("@mamep2026/plugin-api/host")],
    platform: "node",
  });
  const parsed = pluginPackageSchema.parse(distribution);
  const verified = await verifyPluginIntegrity(parsed, async (input) =>
    createHash("sha256").update(input).digest("hex"),
  );
  if (!verified.ok) throw new Error(verified.error.technicalMessage);
  const release = path.join(directory, "release");
  await mkdir(release, { recursive: true });
  await writeFile(
    path.join(release, filename ?? manifest.id + ".json"),
    JSON.stringify(distribution) + "\n",
  );
  console.log(
    "Built",
    manifest.id,
    resources.map((item) => item.path + " " + item.content.length).join(", "),
  );
}
