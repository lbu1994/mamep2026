import { createHash } from "node:crypto";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}
export function packageResources(manifest, resources) {
  const digest = createHash("sha256")
    .update(JSON.stringify(canonical({ manifest, resources })))
    .digest("hex");
  return {
    format: "mamep-plugin",
    schemaVersion: 0,
    manifest,
    resources,
    integrity: { algorithm: "SHA-256", encoding: "utf-8", digest },
  };
}
