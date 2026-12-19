import { extensionResources } from "@mamep2026/plugin-api/host";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { ok } from "@mamep2026/domain";
import {
  createPluginApproval,
  pluginManifestSchema,
  type PluginStorePort,
  type StoredPlugin,
} from "@mamep2026/plugin-api/host";
import {
  authorizeStoredDeviceTool,
  captureStoredDeviceToolAccess,
  reconcileStoredDeviceGrants,
} from "./device-tool-access";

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
    resources: extensionResources("export function activate() {}"),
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
  const opened = await captureStoredDeviceToolAccess(store, record.manifest.id);
  if (!opened.ok) throw new Error("Expected a valid device grant");
  const unrelated = {
    ...record,
    manifest: { ...record.manifest, id: "unrelated" },
  };
  reconcileStoredDeviceGrants(store, {
    schemaVersion: 0,
    plugins: [unrelated, structuredClone(record)],
  });
  expect(opened.value()).toEqual(ok(undefined));
  const replacement = {
    ...record,
    resources: extensionResources(
      record.resources?.[0]?.content + "\n// replaced",
    ),
  };
  replacement.approval = await createPluginApproval(
    replacement,
    async (source) => createHash("sha256").update(source).digest("hex"),
  );
  reconcileStoredDeviceGrants(store, {
    schemaVersion: 0,
    plugins: [replacement],
  });
  expect(opened.value().ok).toBe(false);
  record.enabled = false;
  expect(
    await authorizeStoredDeviceTool(store, "device-fixture"),
  ).toMatchObject({ ok: false });
  record.enabled = true;
  record.resources = extensionResources(record.resources?.[0]?.content + "\n");
  expect(
    await authorizeStoredDeviceTool(store, "device-fixture"),
  ).toMatchObject({ ok: false });
});
