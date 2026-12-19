import { extensionResources } from "../resources/resources";
import { describe, expect, it } from "vitest";
import { browserCapabilities } from "@mamep2026/domain";
import {
  getRequiredPluginExecution,
  pluginManifestSchema,
  supportsPluginCapability,
} from "../manifest/manifest";
import { createPluginApproval, matchesPluginApproval } from "../permissions/plugin-approval";
import { parsePluginStoreData, type StoredPlugin } from "../persistence/plugin-store";

it("resolves requirements from the execution platform rather than a universal browser default", () => {
  expect(supportsPluginCapability(browserCapabilities, "modbus-rtu")).toBe(
    true,
  );
  expect(supportsPluginCapability(browserCapabilities, "modbus-tcp")).toBe(
    false,
  );
  expect(
    supportsPluginCapability(
      { ...browserCapabilities, modbusTcp: true },
      "modbus-tcp",
    ),
  ).toBe(true);
  expect(
    supportsPluginCapability(browserCapabilities, "unregistered-capability"),
  ).toBe(false);
});

const manifest = pluginManifestSchema.parse({
  id: "execution",
  name: "Execution",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "Execution requirements",
  platform: { web: true, node: true },
});
const hash = async () => "a".repeat(64);

describe("declared plugin execution requirements", () => {
  it("defaults legacy manifests to isolation and rejects unknown versions and modes", () => {
    expect(getRequiredPluginExecution(manifest)).toBe("isolated");
    for (const executionRequirements of [
      { version: 2, requiredExecution: "same-process" },
      { version: 0, requiredExecution: "automatic" },
      { requiredExecution: "same-process" },
      { version: 0, requiredExecution: "same-process", reason: " " },
    ]) {
      expect(
        pluginManifestSchema.safeParse({ ...manifest, executionRequirements })
          .success,
      ).toBe(false);
    }
  });

  it("rejects a mismatched mode even with an otherwise valid approval digest", async () => {
    const record: StoredPlugin = {
      manifest,
      enabled: true,
      resources: extensionResources("source"),
      executionMode: "same-process",
    };
    const approval = await createPluginApproval(record, hash);
    expect(await matchesPluginApproval({ ...record, approval }, hash)).toBe(
      false,
    );
    const declared = {
      ...record,
      manifest: {
        ...manifest,
        executionRequirements: {
          version: 0 as const,
          requiredExecution: "same-process" as const,
        },
      },
    };
    expect(
      await matchesPluginApproval(
        { ...declared, approval: await createPluginApproval(declared, hash) },
        hash,
      ),
    ).toBe(true);
  });

  it.each([4, 5, 6])(
    "retains v%s source but removes consent and disables executable records",
    async (schemaVersion) => {
      const executable: StoredPlugin = {
        manifest,
        enabled: true,
        resources: extensionResources("source"),
        executionMode: "isolated",
      };
      executable.approval = await createPluginApproval(executable, hash);
      const result = parsePluginStoreData({
        schemaVersion,
        plugins: [executable, { manifest, enabled: true }],
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "PLUGIN_STORE_SCHEMA_INVALID" },
      });
    },
  );
});
