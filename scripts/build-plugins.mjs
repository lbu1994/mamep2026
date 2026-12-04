/** Build manually installed packages from the local plugin directories. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlugins } from "./lib/build-plugins.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await buildPlugins(root);
