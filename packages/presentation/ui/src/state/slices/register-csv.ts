import {
  validateWorkspaceExpansion,
  type RegisterSheet,
  type RowId,
  type Workspace,
} from "@mamep2026/domain";
import {
  rowDataTypeError,
  pushEntry,
  renumberRows,
  snapshotSheet,
} from "@mamep2026/register-table";
import type { RegisterCsvImportPreview } from "@mamep2026/register-table/register-csv";
import {
  createNamedSheet,
  initializeSheetNameCounters,
} from "../../features/sheet/sheet-naming";
import type {
  AppStoreState,
  StoreReader,
  StoreSetter,
} from "../app-store-types";

export type CsvOperation = "new" | "append" | "insert" | "replace";
export interface CsvTarget {
  sheet: RegisterSheet;
  workspaceId: Workspace["workspaceId"];
  resolver: AppStoreState["dataTypeResolver"];
  anchor: RowId | null;
}

/** Polling can change readings during preview. Only keep the preview if
 * the layout, row identities and type resolver still match. */
function targetMatches(
  state: AppStoreState,
  target: CsvTarget,
  sheet: RegisterSheet,
) {
  const source = target.sheet;
  return (
    state.workspace.workspaceId === target.workspaceId &&
    (state.activeSheetId ?? state.workspace.activeSheetId) === source.sheetId &&
    !state.unavailablePluginSheetIds.has(source.sheetId) &&
    state.dataTypeResolver === target.resolver &&
    sheet.open &&
    sheet.type === source.type &&
    sheet.addressLayout === source.addressLayout &&
    sheet.registerRadix === source.registerRadix &&
    sheet.rows.length === source.rows.length &&
    sheet.rows.every((row, index) => row.rowId === source.rows[index]?.rowId)
  );
}

export function createRegisterCsvSlice(set: StoreSetter, get: StoreReader) {
  return {
    applyRegisterCsvImport(
      target: CsvTarget,
      preview: RegisterCsvImportPreview,
      operation: CsvOperation,
      name: string,
    ): "ok" | "stale" | "limit" {
      const state = get();
      const source = state.workspace.sheets.find(
        (item) => item.sheetId === target.sheet.sheetId,
      );
      if (
        !source ||
        !targetMatches(state, target, source) ||
        !preview.rows.length ||
        preview.rows.some(
          (row) =>
            rowDataTypeError(
              source.type,
              row,
              state.dataTypeResolver,
              source.addressLayout,
            ) !== null,
        )
      )
        return "stale";
      const index = source.rows.findIndex((row) => row.rowId === target.anchor);
      if (
        operation === "insert" &&
        (index < 0 || state.selectedRowIds.at(-1) !== target.anchor)
      )
        return "stale";
      let workspace = state.workspace;
      let sheet: RegisterSheet;
      if (operation === "new") {
        const created = createNamedSheet(workspace, source.type);
        sheet = {
          ...created.sheet,
          ...preview.settings,
          name: name.trim() || created.sheet.name,
          addressLayout: source.addressLayout,
          registerRadix: source.addressLayout?.scalarTypes
            ? "hex"
            : (preview.settings.registerRadix ?? source.registerRadix),
          rows: preview.rows,
        };
        workspace = initializeSheetNameCounters({
          ...created.workspace,
          sheets: [...workspace.sheets, sheet],
        });
      } else {
        const rows = operation === "replace" ? [] : [...source.rows];
        const position = operation === "insert" ? index : rows.length;
        sheet = {
          ...source,
          updatedAt: Date.now(),
          rows: renumberRows([
            ...rows.slice(0, position),
            ...preview.rows,
            ...rows.slice(position),
          ]),
        };
        workspace = {
          ...workspace,
          sheets: workspace.sheets.map((item) =>
            item === source ? sheet : item,
          ),
        };
      }
      if (!validateWorkspaceExpansion(workspace).ok) return "limit";
      const history = pushEntry(state, {
        kind: "sheet",
        sheetId: sheet.sheetId,
        before: operation === "new" ? null : snapshotSheet(source),
        after: snapshotSheet(sheet),
      });
      set({
        ...history,
        workspace: {
          ...workspace,
          activeSheetId: sheet.sheetId,
          updatedAt: Date.now(),
        },
        selectedRowIds: [],
        activeSheetId: sheet.sheetId,
      });
      return "ok";
    },
  };
}
