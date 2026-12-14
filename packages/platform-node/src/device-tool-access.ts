import { createHash } from "node:crypto";
import { fail, ok, type Result } from "@mamep2026/domain";
import {
  matchesPluginApproval,
  pluginApprovalContent,
  type StoredPlugin,
  type PluginStoreData,
  pluginPermissionDenied,
  type PluginStorePort,
} from "@mamep2026/plugin-api/host";

interface Grant {
  current: boolean;
  fingerprint?: string;
}

const stores = new WeakMap<PluginStorePort, Map<string, Grant>>();

function fingerprint(record: StoredPlugin, verifiedDigest?: string): string {
  const digest =
    verifiedDigest ??
    createHash("sha256")
      .update(
        pluginApprovalContent(
          record.manifest,
          record.entrySource,
          record.executionMode,
          record.integrity,
        ),
      )
      .digest("hex");
  return JSON.stringify([
    digest,
    record.approval?.contentDigest,
    record.approval?.version,
    [...(record.approval?.permissions ?? [])].sort(),
  ]);
}

const denied = () =>
  fail(
    pluginPermissionDenied(
      "Device tool permission was not approved or was revoked.",
    ),
  );

/** Invalidate only grants whose approved owner has changed, including opens awaiting verification. */
export function reconcileStoredDeviceGrants(
  store: PluginStorePort,
  snapshot: PluginStoreData,
): void {
  const grants = stores.get(store);
  if (!grants?.size) return;
  for (const [id, grant] of grants) {
    const record = snapshot.plugins.find((item) => item.manifest.id === id);
    const next =
      record?.enabled && record.approval ? fingerprint(record) : null;
    if (
      next === null ||
      (grant.fingerprint !== undefined && grant.fingerprint !== next)
    ) {
      grant.current = false;
      grants.delete(id);
    } else {
      grant.fingerprint = next;
    }
  }
}

/** Re-read consent at every native call and bind the transfer to its opening approval. */
export async function captureStoredDeviceToolAccess(
  store: PluginStorePort,
  pluginId: string,
): Promise<Result<() => Result<void>>> {
  let grants = stores.get(store);
  if (!grants) {
    grants = new Map();
    stores.set(store, grants);
  }
  let grant = grants.get(pluginId);
  if (!grant) {
    grant = { current: true };
    grants.set(pluginId, grant);
  }
  const loaded = await store.load();
  const plugin = loaded.ok
    ? loaded.value.plugins.find((item) => item.manifest.id === pluginId)
    : undefined;
  if (
    plugin?.enabled &&
    plugin.entrySource !== undefined &&
    ["ui-contribution", "communication", "device-write"].every((permission) =>
      plugin.manifest.permissions.some((item) => item === permission),
    ) &&
    (await matchesPluginApproval(plugin, async (content) =>
      createHash("sha256").update(content).digest("hex"),
    ))
  ) {
    const identity = fingerprint(plugin, plugin.approval?.contentDigest);
    if (
      grant.current &&
      (grant.fingerprint === undefined || grant.fingerprint === identity)
    ) {
      grant.fingerprint = identity;
      const captured = grant;
      return ok(() => (captured.current ? ok(undefined) : denied()));
    }
  }
  grant.current = false;
  if (grants.get(pluginId) === grant) grants.delete(pluginId);
  return loaded.ok ? denied() : loaded;
}

export async function authorizeStoredDeviceTool(
  store: PluginStorePort,
  pluginId: string,
): Promise<Result<void>> {
  const access = await captureStoredDeviceToolAccess(store, pluginId);
  return access.ok ? access.value() : access;
}
