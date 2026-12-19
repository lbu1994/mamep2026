import { createEmptyWorkspace, type RegisterSheet } from "@mamep2026/domain";
import type { MamepHostApi } from "@mamep2026/platform-api";
import { serializeWorkspaceSnapshot } from "@mamep2026/workspace";

/** Serialize only the requesting plugin's own sheet, using the existing validated storage format. */
export function hostStoredSheetCheck(
  bridge: Pick<MamepHostApi, "hostPluginState">,
) {
  return async (
    pluginId: string,
    generation: number,
    sheet: RegisterSheet,
  ): Promise<boolean | null> => {
    if (!bridge.hostPluginState || sheet.type.split(":")[0] !== pluginId)
      return null;
    const serialized = serializeWorkspaceSnapshot({
      ...createEmptyWorkspace(),
      sheets: [sheet],
      activeSheetId: sheet.sheetId,
    });
    if (!serialized.ok) return null;
    const reply = await bridge.hostPluginState({
      pluginId,
      generation,
      workspace: serialized.value.data,
    });
    return reply.ok ? (reply.value.storedSheetAccepted ?? null) : null;
  };
}
