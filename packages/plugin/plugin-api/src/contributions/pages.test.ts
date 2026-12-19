/// <reference types="node" />
import { it, expect } from "vitest";
import { decodeToolBytes, encodeToolBytes } from "../resources/binary";
import { pluginPackageSchema } from "../manifest/plugin-package";
import { extensionResources, resourcesSchema } from "../resources/resources";
import { storedPluginSchema } from "../persistence/plugin-store";
import { pageListSchema } from "./pages";
const view = { id: "main", title: { "en-US": "View" }, entry: "view.js" };
const manifest = {
  id: "plugin",
  name: "Sample",
  version: "0.1.0",
  apiVersion: "0.0",
  description: "",
  platform: { web: true, node: false },
  permissions: ["ui-contribution"],
  contributes: { pages: [view] },
};
const resources = extensionResources("export function start(){}", "view.js");
const pack = {
  format: "mamep-plugin",
  schemaVersion: 0,
  manifest,
  resources,
  integrity: {
    algorithm: "SHA-256",
    encoding: "utf-8",
    digest: "a".repeat(64),
  },
};
it("allows only independent pages with declared resources and permission", () => {
  expect(pluginPackageSchema.safeParse(pack).success).toBe(true);
  expect(
    storedPluginSchema.safeParse({ manifest, enabled: true }).success,
  ).toBe(false);
  expect(
    storedPluginSchema.safeParse({ manifest, enabled: true, resources })
      .success,
  ).toBe(true);
  expect(pageListSchema.parse([view])[0]).toMatchObject({
    instance: "single",
    retention: "keep-alive",
    placement: "sidebar",
  });
  for (const invalid of [
    { ...pack, entrySource: "code" },
    { ...pack, resources: [] },
    { ...pack, resources: extensionResources("code") },
    { ...pack, manifest: { ...manifest, permissions: [] } },
    {
      ...pack,
      manifest: { ...manifest, workers: [{ id: "w", entry: "missing.js" }] },
    },
  ])
    expect(pluginPackageSchema.safeParse(invalid).success).toBe(false);
});
it("rejects obsolete controls, unknown fields, duplicate IDs and undeclared bindings", () => {
  for (const contributes of [
    { tools: [] },
    { settings: [] },
    { pages: [view, view] },
    { pages: [view], panels: [view] },
    { pages: [{ ...view, controls: [] }] },
    { pages: [view], keybindings: [{ page: "other", key: "F1" }] },
    { pages: [{ ...view, entry: "../entry.js" }] },
  ])
    expect(
      pluginPackageSchema.safeParse({
        ...pack,
        manifest: { ...manifest, contributes },
      }).success,
    ).toBe(false);
});
it("rejects unsafe paths, oversized code, malformed data and duplicate resource names", () => {
  for (const list of [
    [...resources, ...resources],
    extensionResources("x".repeat(2 * 1024 * 1024 + 1)),
    extensionResources("code", "../file"),
    extensionResources("code", "https://example.com"),
    [{ path: "a.wasm", type: "wasm", encoding: "base64", content: "AB==" }],
    [{ path: "a.wasm", type: "wasm", encoding: "base64", content: "AAB=" }],
    [{ path: "a.wasm", type: "wasm", encoding: "base64", content: "!AAA" }],
  ])
    expect(resourcesSchema.safeParse(list).success).toBe(false);
});
it("round-trips every byte and rejects noncanonical padding", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
  expect(
    Buffer.from(decodeToolBytes(encodeToolBytes(bytes))).equals(
      Buffer.from(bytes),
    ),
  ).toBe(true);
  for (const invalid of ["AB==", "AA=", "A==="])
    expect(() => decodeToolBytes(invalid)).toThrow();
});
it("decodes large Base64 without a recursive regular expression", () => {
  const bytes = new Uint8Array(1024 * 1024);
  expect(
    Buffer.from(decodeToolBytes(encodeToolBytes(bytes))).equals(
      Buffer.from(bytes),
    ),
  ).toBe(true);
});
