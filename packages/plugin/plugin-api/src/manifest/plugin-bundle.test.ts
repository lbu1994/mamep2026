import { extensionResources, packageContent } from "../resources/resources";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pluginManifestSchema } from "./manifest";
import {
  parsePluginBundleJson,
  parsePluginDistributionJson,
} from "./plugin-package";

const manifest = (id: string) =>
  pluginManifestSchema.parse({
    id,
    name: id,
    version: "1.0.0",
    apiVersion: "0.0",
    description: "",
    platform: { web: true, node: true },
  });

const source = "export function activate() {}";
const integrity = (id: string) => ({
  algorithm: "SHA-256" as const,
  encoding: "utf-8" as const,
  digest: createHash("sha256")
    .update(packageContent(manifest(id), extensionResources(source)), "utf8")
    .digest("hex"),
});

const manifestOnlyPackage = (id: string) => ({
  format: "mamep-plugin" as const,
  schemaVersion: 0 as const,
  manifest: manifest(id),
});

const executablePackage = (id: string) => ({
  ...manifestOnlyPackage(id),
  resources: extensionResources(source),
  integrity: integrity(id),
});

const bundle = (plugins: unknown[]) => ({
  format: "mamep-plugin-bundle",
  schemaVersion: 0,
  plugins,
});

describe("plugin bundle distribution", () => {
  it("parses a bundle and preserves every package", () => {
    const parsed = parsePluginBundleJson(
      JSON.stringify(bundle([manifestOnlyPackage("one"), executablePackage("two")])),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.plugins.map((plugin) => plugin.manifest.id)).toEqual([
      "one",
      "two",
    ]);
    expect(parsed.value.plugins[1]?.resources?.[0]?.content).toBe(source);
    expect(parsed.value.plugins[1]?.integrity).toEqual(integrity("two"));
  });

  it("rejects empty, duplicate and malformed entries", () => {
    for (const data of [
      bundle([]),
      bundle([manifestOnlyPackage("same"), manifestOnlyPackage("same")]),
      bundle([{ format: "mamep-plugin", schemaVersion: 0, manifest: {} }]),
      bundle([manifestOnlyPackage("one"), { format: "mamep-plugin" }]),
      { ...bundle([manifestOnlyPackage("one")]), extra: true },
      { ...bundle([manifestOnlyPackage("one")]), schemaVersion: 1 },
      { ...bundle([manifestOnlyPackage("one")]), format: "other" },
    ]) {
      expect(parsePluginBundleJson(JSON.stringify(data)).ok).toBe(false);
    }
    expect(parsePluginBundleJson("{broken").ok).toBe(false);
  });

  it("enforces the per-package source budget", () => {
    const oversized = {
      ...executablePackage("oversized"),
      resources: extensionResources("x".repeat(2 * 1024 * 1024 + 1)),
    };
    expect(
      parsePluginBundleJson(JSON.stringify(bundle([oversized]))).ok,
    ).toBe(false);
  });

  it("distinguishes single packages from bundles", () => {
    const single = parsePluginDistributionJson(
      JSON.stringify(manifestOnlyPackage("single")),
    );
    expect(single.ok && single.value.format).toBe("mamep-plugin");

    const grouped = parsePluginDistributionJson(
      JSON.stringify(bundle([manifestOnlyPackage("grouped")])),
    );
    expect(grouped.ok && grouped.value.format).toBe("mamep-plugin-bundle");
  });
});
