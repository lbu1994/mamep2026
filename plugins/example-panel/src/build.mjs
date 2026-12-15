import { buildPage } from "../../../scripts/lib/build-page.mjs";
import { fileURLToPath } from "node:url";
await buildPage(fileURLToPath(new URL("../", import.meta.url)), {
  filename: "manifest.json",
});
