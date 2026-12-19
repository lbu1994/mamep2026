/** Build manually installed packages from the local plugin directories. */
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlugins } from "../lib/build-plugins.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// 使用与安装、恢复一致的校验器。只在构建阶段加载仓库内的 TypeScript。
const result = await build({
  absWorkingDir: path.join(root, "packages/plugin/plugin-api"),
  entryPoints: ["@mamep2026/plugin-api/testing"],
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "es2022",
});
const { packagedManifestSchema } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);
await buildPlugins(root, (manifest) => {
  const parsed = packagedManifestSchema.safeParse(manifest);
  if (!parsed.success)
    throw new Error(`[build:plugins] ${manifest.id}: ${parsed.error.message}`);
});
