import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const result = await build({
  entryPoints: [
    fileURLToPath(
      new URL(
        "../../packages/plugin/plugin-api/src/devices/schema.ts",
        import.meta.url,
      ),
    ),
  ],
  platform: "node",
  bundle: true,
  format: "esm",
  write: false,
});
const { deviceJsonSchema } = await import(
  "data:text/javascript;base64," +
    Buffer.from(result.outputFiles[0].contents).toString("base64")
);
writeFileSync(
  new URL("../../docs/ref/device-description.schema.json", import.meta.url),
  JSON.stringify(deviceJsonSchema(), null, 2) + "\n",
);
