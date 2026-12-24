import { createEmptyWorkspace, isLegacyWorkspace, type Workspace } from "@mamep2026/domain";
import { parseWorkspace, serializeWorkspace, type WorkspaceData } from "@mamep2026/workspace";
import { decodeText } from "./workspace-files";

export const WORKSPACE_STATE_KEY = "mamep2026.workspace.v1";

export const MAX_PENDING_OPERATIONS = 32;

export interface StoredWorkspace {
  storageVersion: 0;
  main: string | null;
  backup: string | null;
  file: string | null;
  local: string | null;
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function legacySharedWorkspace(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const shared: unknown = JSON.parse(decodeText(raw));
    return record(shared) && shared.storageVersion === 0 && isLegacyWorkspace(shared.workspace);
  } catch {
    return false;
  }
}

export function readState(value: unknown): StoredWorkspace {
  if (
    !record(value) ||
    value.storageVersion !== 0 ||
    !["main", "backup", "file", "local"].every(
      (key) => value[key] === null || typeof value[key] === "string",
    ) ||
    (value.file !== null && value.local === null)
  ) {
    throw new Error("Invalid VSCode workspace state. The original state has been retained.");
  }
  return {
    storageVersion: 0,
    main: value.main as string | null,
    backup: value.backup as string | null,
    file: value.file as string | null,
    local: value.local as string | null,
  };
}

export function parse(text: string): Workspace {
  const result = parseWorkspace(JSON.parse(text));
  if (!result.ok) throw new Error(result.error.technicalMessage);
  return result.value;
}

export function split(workspace: Workspace): { shared: string; local: string } {
  const data = JSON.parse(serializeWorkspace(workspace)) as WorkspaceData;
  const {
    activeSheetId,
    activeConnectionProfileId,
    connectionProfiles,
    pollingSettings,
    panelLayout,
    preferences,
    pluginStates,
    ...shared
  } = data;
  return {
    shared: JSON.stringify({
      storageVersion: 0,
      workspace: {
        ...shared,
        sheets: shared.sheets.map(
          ({ columnWidths: _widths, columnOrder: _order, ...sheet }) => sheet,
        ),
      },
    }),
    local: JSON.stringify({
      activeSheetId,
      activeConnectionProfileId,
      connectionProfiles,
      pollingSettings,
      panelLayout,
      preferences,
      pluginStates,
      sheetLayouts: data.sheets.map(({ sheetId, columnWidths, columnOrder }) => ({
        sheetId,
        columnWidths,
        columnOrder,
      })),
    }),
  };
}

export function join(
  sharedText: string,
  localText: string | null,
  language: Workspace["preferences"]["language"] = "en-US",
): Workspace {
  const shared: unknown = JSON.parse(sharedText);
  const local: unknown = localText === null ? {} : JSON.parse(localText);
  if (!record(shared) || shared.storageVersion !== 0 || !record(shared.workspace) || !record(local))
    throw new Error("Invalid shared workspace format");
  const defaults = JSON.parse(serializeWorkspace(createEmptyWorkspace(undefined, language))) as WorkspaceData;
  if (localText !== null && !Array.isArray(local.sheetLayouts))
    throw new Error("Invalid local sheet layouts");
  const layouts = Array.isArray(local.sheetLayouts) ? local.sheetLayouts : [];
  const sheets: unknown = shared.workspace.sheets;
  if (!Array.isArray(sheets)) throw new Error("Invalid shared workspace sheets");
  // Only the explicit local fields can override shared data. Never load plugin grants from a file.
  const merged = {
    ...shared.workspace,
    activeSheetId: localText === null ? null : local.activeSheetId,
    activeConnectionProfileId: localText === null ? null : local.activeConnectionProfileId,
    connectionProfiles: localText === null ? [] : local.connectionProfiles,
    pollingSettings: localText === null ? defaults.pollingSettings : local.pollingSettings,
    panelLayout: localText === null ? defaults.panelLayout : local.panelLayout,
    preferences: localText === null ? defaults.preferences : local.preferences,
    pluginStates: localText === null ? [] : local.pluginStates,
    sheets: sheets.map((sheet: unknown) => {
      if (!record(sheet)) throw new Error("Invalid shared sheet");
      const layout: unknown = layouts.find(
        (entry: unknown) => record(entry) && entry.sheetId === sheet.sheetId,
      );
      return {
        ...sheet,
        columnWidths: record(layout) ? layout.columnWidths : {},
        columnOrder: record(layout) ? layout.columnOrder : null,
      };
    }),
  };
  const result = parseWorkspace(merged);
  if (!result.ok) throw new Error(result.error.technicalMessage);
  if (!result.value.sheets.some((sheet) => sheet.sheetId === result.value.activeSheetId))
    result.value.activeSheetId = result.value.sheets.find((sheet) => sheet.open)?.sheetId ?? null;
  return result.value;
}

/** Local layout edits may advance timestamps without changing any shared content. */
export function sharedContent(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  if (!record(parsed) || !record(parsed.workspace) || !Array.isArray(parsed.workspace.sheets))
    return parsed;
  return {
    ...parsed,
    workspace: {
      ...parsed.workspace,
      updatedAt: 0,
      sheets: parsed.workspace.sheets.map((sheet: unknown) =>
        record(sheet) ? { ...sheet, updatedAt: 0 } : sheet,
      ),
    },
  };
}
