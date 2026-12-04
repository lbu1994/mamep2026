import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { ok } from "@mamep2026/domain";
import {
  createPluginApproval,
  pluginManifestSchema,
  type PluginStorePort,
  type StoredPlugin,
} from "@mamep2026/plugin-api";
import { authorizeStoredDeviceTool } from "./device-tool-access";

it("requires saved approval and rejects disabled, modified or unapproved device tools", async () => {
  const record: StoredPlugin = {
    manifest: pluginManifestSchema.parse({
      id: "device-fixture",
      name: "Fixture",
      description: "Fixture",
      version: "1.0.0",
      apiVersion: "0.0",
      platform: { web: true, node: false },
      permissions: ["ui-contribution", "communication", "device-write"],
    }),
    enabled: true,
    entrySource: "export function activate() {}",
    executionMode: "isolated",
  };
  const store: PluginStorePort = {
    load: async () => ok({ schemaVersion: 0, plugins: [record] }),
    save: async () => ok(undefined),
  };
  expect(
    await authorizeStoredDeviceTool(store, "device-fixture"),
  ).toMatchObject({ ok: false });
  record.approval = await createPluginApproval(record, async (source) =>
    createHash("sha256").update(source, "utf8").digest("hex"),
  );
  expect(await authorizeStoredDeviceTool(store, "device-fixture")).toEqual(
    ok(undefined),
  );
  expect(await authorizeStoredDeviceTool(store, "unknown")).toMatchObject({
    ok: false,
  });
  record.enabled = false;
  expect(
    await authorizeStoredDeviceTool(store, "device-fixture"),
  ).toMatchObject({ ok: false });
  record.enabled = true;
  record.entrySource += "\n";
  expect(
    await authorizeStoredDeviceTool(store, "device-fixture"),
  ).toMatchObject({ ok: false });
});
