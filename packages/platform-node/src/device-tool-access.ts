import { createHash } from "node:crypto";
import { fail, ok, type Result } from "@mamep2026/domain";
import {
  matchesPluginApproval,
  pluginPermissionDenied,
  type PluginStorePort,
} from "@mamep2026/plugin-api";

/** Recheck saved consent at the native boundary; renderer claims are not authorization. */
export async function authorizeStoredDeviceTool(
  store: PluginStorePort,
  pluginId: string,
): Promise<Result<void>> {
  const loaded = await store.load();
  if (!loaded.ok) return loaded;
  const plugin = loaded.value.plugins.find(
    (item) => item.manifest.id === pluginId,
  );
  if (
    plugin === undefined ||
    !plugin.enabled ||
    plugin.entrySource === undefined ||
    !["ui-contribution", "communication", "device-write"].every((permission) =>
      plugin.manifest.permissions.some((item) => item === permission),
    ) ||
    !(await matchesPluginApproval(plugin, async (content) =>
      createHash("sha256").update(content, "utf8").digest("hex"),
    ))
  ) {
    return fail(
      pluginPermissionDenied(
        "Device tool permission was not approved or was revoked.",
      ),
    );
  }
  return ok(undefined);
}
