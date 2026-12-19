/// <reference types="node" />
import { extensionResources, packageContent } from "../resources/resources";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPluginApproval, matchesPluginApproval } from "../permissions/plugin-approval";
import { pluginManifestSchema } from "./manifest";
import {
  createPluginIntegrity,
  parsePluginJson,
  verifyPluginIntegrity,
} from "./plugin-package";

const manifest = pluginManifestSchema.parse({
  id: "package-test",
  name: "Package",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "",
  platform: { web: true, node: true },
});
const hash = async (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");
const source = '\uFEFF// 中文 😀\r\nexport const value = "\\n";\r\n';

describe("plugin JSON distribution", () => {
  it("preserves UTF-8 bytes, BOM, CRLF and escapes through JSON serialization", async () => {
    const integrity = await createPluginIntegrity(
      packageContent(manifest, extensionResources(source)),
      hash,
    );
    const parsed = parsePluginJson(
      JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest,
        resources: extensionResources(source),
        integrity,
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.resources?.[0]?.content).toBe(source);
    expect(await verifyPluginIntegrity(parsed.value, hash)).toEqual({
      ok: true,
      value: undefined,
    });
    for (const entrySource of [
      source.trim(),
      source.replaceAll("\r\n", "\n"),
      source + " ",
    ]) {
      expect(
        (
          await verifyPluginIntegrity(
            { ...parsed.value, resources: extensionResources(entrySource) },
            hash,
          )
        ).ok,
      ).toBe(false);
    }
  });

  it("matches the independent SHA-256 abc vector", async () => {
    expect(await createPluginIntegrity("abc", hash)).toEqual({
      algorithm: "SHA-256",
      encoding: "utf-8",
      digest:
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    });
  });

  it("accepts manifest-only packages and legacy bare manifests without code fields", () => {
    for (const data of [
      { format: "mamep-plugin", schemaVersion: 0, manifest },
    ]) {
      const parsed = parsePluginJson(JSON.stringify(data));
      expect(parsed.ok && parsed.value.manifest).toEqual(manifest);
      expect(parsed.ok && parsed.value.resources?.[0]?.content).toBeUndefined();
    }
  });

  it("rejects malformed, unsupported and incomplete package fields", async () => {
    const integrity = await createPluginIntegrity(
      packageContent(manifest, extensionResources(source)),
      hash,
    );
    const pack = {
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest,
      resources: extensionResources(source),
      integrity,
    };
    for (const data of [
      manifest,
      { ...pack, schemaVersion: 1 },
      {
        ...pack,
        manifest: {
          ...manifest,
          contributes: {
            protocols: [{ protocolId: "old-wire", titleKey: "old" }],
          },
        },
      },
      { ...pack, manifest: { ...manifest, apiVersion: "2.2" } },
      { ...pack, manifest: { ...manifest, apiVersion: "0.1" } },
      { ...pack, schemaVersion: 2 },
      { ...pack, format: "other" },
      { ...pack, resources: undefined },
      { ...pack, integrity: undefined },
      { ...pack, integrity: { ...integrity, algorithm: "MD5" } },
      { ...pack, integrity: { ...integrity, encoding: "base64" } },
      { ...pack, integrity: { ...integrity, digest: "broken" } },
      { ...pack, extra: true },
      { ...manifest, resources: extensionResources(source) },
    ])
      expect(parsePluginJson(JSON.stringify(data)).ok).toBe(false);
    expect(parsePluginJson("{broken").ok).toBe(false);
    expect(
      (
        await verifyPluginIntegrity(
          { manifest, resources: extensionResources(source) },
          hash,
        )
      ).ok,
    ).toBe(false);
    expect(
      (
        await verifyPluginIntegrity(pack, async () => {
          throw new Error("hash unavailable");
        })
      ).ok,
    ).toBe(false);
  });

  it("binds integrity metadata to consent even when a changed source has a matching new hash", async () => {
    const record = {
      manifest,
      enabled: true,
      resources: extensionResources(source),
      executionMode: "isolated" as const,
      integrity: await createPluginIntegrity(
        packageContent(manifest, extensionResources(source)),
        hash,
      ),
    };
    const approval = await createPluginApproval(record, hash);
    expect(await matchesPluginApproval({ ...record, approval }, hash)).toBe(
      true,
    );
    const changed = {
      ...record,
      approval,
      resources: extensionResources(source + " "),
      integrity: await createPluginIntegrity(
        packageContent(manifest, extensionResources(source + " ")),
        hash,
      ),
    };
    expect((await verifyPluginIntegrity(changed, hash)).ok).toBe(true);
    expect(await matchesPluginApproval(changed, hash)).toBe(false);
    expect(
      await matchesPluginApproval(
        { ...record, approval, integrity: undefined },
        hash,
      ),
    ).toBe(false);
  });
});
