import { createHash } from "node:crypto";

export const probeManifest = {
  id: "storage-isolation-regression",
  name: "Storage isolation regression",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "Read-only storage capability check",
  requiredCapabilities: [],
  platform: { web: true, node: false },
  permissions: [],
  contributes: {},
};

export const probeSource = `export const manifest = ${JSON.stringify(probeManifest)};
export function activate() {
  if (typeof globalThis.mamepHost !== "undefined") throw new Error("Host bridge is visible");
  const passed = () => console.info("Read-only storage probe passed");
  let request;
  try { request = indexedDB.open("mamep-readonly-capability-probe"); }
  catch (error) {
    if (error.name === "SecurityError") return passed();
    throw error;
  }
  return new Promise((resolve, reject) => {
    // Never create a database or store. An upgrade would mean the request was allowed.
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => {
      request.result.close();
      reject(new Error("The isolated origin can open databases"));
    };
    request.onerror = (event) => {
      event.preventDefault();
      if (request.error.name === "SecurityError") {
        passed();
        resolve();
      } else reject(request.error);
    };
  });
}`;

export function executableFixture(manifest: object, entrySource: string) {
  return {
    format: "mamep-plugin",
    schemaVersion: 0,
    manifest,
    entrySource,
    integrity: {
      algorithm: "SHA-256" as const,
      encoding: "utf-8" as const,
      digest: createHash("sha256").update(entrySource, "utf8").digest("hex"),
    },
  };
}
