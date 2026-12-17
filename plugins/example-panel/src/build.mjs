import { buildPage } from "@mamep2026/plugin-ui/build";
import { fileURLToPath } from "node:url";
await buildPage(fileURLToPath(new URL("../", import.meta.url)), {
  filename: "manifest.json",
});
