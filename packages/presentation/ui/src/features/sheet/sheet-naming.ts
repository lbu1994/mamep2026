import {
  CORE_TABLE_TYPES,
  createEmptyWorkspace,
  createRegisterSheet,
  type RegisterSheet,
  type SheetType,
  type Workspace,
} from "@mamep2026/domain";
import { en } from "../../i18n";

/** Read the English resource without depending on the active UI language. */
export function sheetTypeName(type: SheetType, englishTitle?: string): string {
  const meta = CORE_TABLE_TYPES.find((candidate) => candidate.id === type);
  const title =
    meta === undefined
      ? (englishTitle ?? type)
      : (Object.entries(en.table.tableType).find(
          ([key]) => `table.tableType.${key}` === meta.titleKey,
        )?.[1] ?? type);
  return title.replace(/\s*\((?:R\/W|R|W)\)\s*$/i, "").trim().toUpperCase() || type.toUpperCase();
}

/** Preserve allocated numbers and recover missing counters from existing names. */
export function initializeSheetNameCounters(
  workspace: Workspace,
  creating?: { type: SheetType; englishTitle: string },
): Workspace {
  const counters = { ...workspace.sheetNameCounters };
  const prefixes = new Map<SheetType, string>();
  let changed = workspace.sheetNameCounters === undefined;
  for (const sheet of workspace.sheets) {
    // Keep previous allocations and recover numbers only from generated names.
    const legacy = /(?:^| )Sheet ([1-9]\d*)$/.exec(sheet.name);
    let prefix = prefixes.get(sheet.type);
    if (prefix === undefined) {
      const title = creating?.type === sheet.type ? creating.englishTitle : undefined;
      prefix = sheetTypeName(sheet.type, title) + " ";
      prefixes.set(sheet.type, prefix);
    }
    const number = sheet.name.startsWith(prefix) ? sheet.name.slice(prefix.length) : "";
    const suffix = Number(legacy?.[1] ?? (/^[1-9]\d*$/.test(number) ? number : 0));
    const next = Number.isSafeInteger(suffix)
      ? Math.min(suffix + 1, Number.MAX_SAFE_INTEGER)
      : 1;
    const previous = Object.hasOwn(counters, sheet.type)
      ? counters[sheet.type]
      : undefined;
    if (previous === undefined || previous < next) {
      counters[sheet.type] = next;
      changed = true;
    }
  }
  return changed ? { ...workspace, sheetNameCounters: counters } : workspace;
}

/** Skip names used by any open or closed sheet. */
function allocateSheetName(
  type: SheetType,
  counters: Record<string, number>,
  names: Set<string>,
  englishTitle?: string,
): string {
  let number = Object.hasOwn(counters, type) ? (counters[type] ?? 1) : 1;
  const prefix = `${sheetTypeName(type, englishTitle)} `;
  while (names.has(`${prefix}${number}`) && number < Number.MAX_SAFE_INTEGER) {
    number += 1;
  }
  if (number >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Sheet name counter is exhausted.");
  }
  const name = `${prefix}${number}`;
  counters[type] = number + 1;
  return name;
}

/** Allocate a unique name and advance only this type's persisted counter. */
export function createNamedSheet(
  workspace: Workspace,
  type: SheetType = "holding-register",
  englishTitle?: string,
): { sheet: RegisterSheet; workspace: Workspace } {
  const initialized = initializeSheetNameCounters(
    workspace,
    englishTitle ? { type, englishTitle } : undefined,
  );
  const counters = { ...initialized.sheetNameCounters };
  const names = new Set(workspace.sheets.map((sheet) => sheet.name));
  return {
    sheet: createRegisterSheet(
      allocateSheetName(type, counters, names, englishTitle),
      workspace.sheets.length,
      type,
    ),
    workspace: {
      ...initialized,
      sheetNameCounters: counters,
    },
  };
}

/** Keep fresh UI workspaces aligned with the English table-type resources. */
export function createNamedWorkspace(): Workspace {
  return createEmptyWorkspace(`${sheetTypeName("holding-register")} 1`);
}

/** Keep the Copy suffix while avoiding names on both open and closed sheets. */
export function copySheetName(
  workspace: Workspace,
  sourceName: string,
): string {
  const names = new Set(workspace.sheets.map((sheet) => sheet.name));
  const base = `${sourceName} Copy`;
  let name = base;
  let number = 2;
  while (names.has(name)) {
    name = `${base} ${number}`;
    number += 1;
  }
  return name;
}
