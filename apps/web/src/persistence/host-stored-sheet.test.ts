import { expect, it, vi } from "vitest";
import { createRegisterSheet, ok } from "@mamep2026/domain";
import type { StoredSheetCheckRequest } from "@mamep2026/plugin-api/host";
import { parseWorkspace } from "@mamep2026/workspace";
import { hostStoredSheetCheck } from "./host-stored-sheet";

it("sends only the owner's saved table to its current Node generation", async () => {
  const sheet = createRegisterSheet("Saved content", 1, "node-owner:words");
  const hostPluginState = vi.fn(async (check?: StoredSheetCheckRequest) => {
    expect(check?.pluginId).toBe("node-owner");
    expect(check?.generation).toBe(7);
    const workspace = parseWorkspace(check?.workspace);
    expect(
      workspace.ok && workspace.value.sheets.map((value) => value.sheetId),
    ).toEqual([sheet.sheetId]);
    return ok({
      schemaVersion: 0 as const,
      revision: 1,
      plugins: [],
      error: null,
      storedSheetAccepted: false,
    });
  });
  const decide = hostStoredSheetCheck({ hostPluginState });
  expect(await decide("other-owner", 7, sheet)).toBeNull();
  expect(hostPluginState).not.toHaveBeenCalled();
  expect(await decide("node-owner", 7, sheet)).toBe(false);
  expect(hostPluginState).toHaveBeenCalledTimes(1);
});
