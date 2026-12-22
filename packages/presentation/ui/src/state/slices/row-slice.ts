import { lookup } from "../../features/devices/state";
import { trackOverrides } from "@mamep2026/register-table";
import { createEmptyRow } from "@mamep2026/domain";
import {
  addRowAfter,
  deleteRows,
  duplicateRow,
  insertRowBefore,
  moveRow,
  moveRowToIndex,
  sortRowsByAddress,
  moveRows,
  renumberRows,
} from "@mamep2026/register-table";
import { snapshotSheet } from "@mamep2026/register-table";
import type { AppStoreState, StoreSetter, StoreReader } from "../app-store-types";
import { findSheetById, pushSheetEntry, commitRowEdit } from "../helpers/row-edit";

export function createRowFieldsSlice(set: StoreSetter, get: StoreReader) {
  return {
    updateRow: (rowId, updater) =>
      set((state) => {
        // 外科手术式更新（性能优化）：只重建包含目标行的 sheet 及其 rows 数组，
        // 其余 sheet 对象与 rows 引用保持不变，避免单行变化（击键/WP 轮询结果）
        // 引发非活动表乃至全应用重渲染。找不到目标行时不产生状态变更。
        const sheetIndex = state.workspace.sheets.findIndex((sheet) =>
          sheet.rows.some((row) => row.rowId === rowId),
        );
        if (sheetIndex === -1) return {};
        const sheet = state.workspace.sheets[sheetIndex];
        if (sheet === undefined) return {};
        const rowIndex = sheet.rows.findIndex((row) => row.rowId === rowId);
        if (rowIndex === -1) return {};
        const current = sheet.rows[rowIndex];
        if (current === undefined) return {};
        const next = updater(current);
        // 性能优化：updater 返回原行引用表示无实际变化（如轮询值未变时 applyPollResult
        // 短路返回原行），直接返回空变更——不重建 rows/sheet/workspace，从而切断
        // 级联重渲染、自动保存与轮询目标重建的整条链路。
        if (next === current) return {};
        const rows = [...sheet.rows];
        const index = lookup(sheet);
        rows[rowIndex] = index ? trackOverrides(current, next, index) : next;
        const sheets = [...state.workspace.sheets];
        sheets[sheetIndex] = { ...sheet, rows, updatedAt: Date.now() };
        return {
          workspace: { ...state.workspace, sheets, updatedAt: Date.now() },
        };
      }),

    setRowName: (rowId, name) =>
      commitRowEdit(get, set, rowId, (row) => ({
        ...row,
        name,
        updatedAt: Date.now(),
      })),
    setRowComment: (rowId, comment) =>
      commitRowEdit(get, set, rowId, (row) => ({
        ...row,
        comment,
        updatedAt: Date.now(),
      })),
  } satisfies Partial<AppStoreState>;
}

export function createRowOrderSlice(set: StoreSetter, get: StoreReader) {
  return {
    addRow: (sheetId) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => {
        const sheets = state.workspace.sheets.map((sheet) => {
          if (sheet.sheetId !== sheetId) return sheet;
          const last = sheet.rows[sheet.rows.length - 1];
          if (last === undefined) {
            return {
              ...sheet,
              rows: renumberRows([
                createEmptyRow(
                  sheet.type,
                  sheet.addressLayout,
                  (type) => get().dataTypeResolver.unitCount(type) ?? 1,
                ),
              ]),
              updatedAt: Date.now(),
            };
          }
          return addRowAfter(sheet, last.rowId, get().dataTypeResolver);
        });
        return {
          workspace: { ...state.workspace, sheets, updatedAt: Date.now() },
        };
      });
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },

    deleteRow: (sheetId, rowId) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? {
                  ...sheet,
                  rows: renumberRows(sheet.rows.filter((r) => r.rowId !== rowId)),
                  updatedAt: Date.now(),
                }
              : sheet,
          ),
          updatedAt: Date.now(),
        },
      }));
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },

    sortRowsByAddress: (sheetId, descending) => {
      const { workspace } = get();
      const sheet = findSheetById(workspace, sheetId);
      if (!sheet) return;
      const updated = sortRowsByAddress(sheet, descending);
      if (sheet === updated) return;
      set({
        workspace: {
          ...workspace,
          sheets: workspace.sheets.map((s) => (s === sheet ? updated : s)),
          updatedAt: updated.updatedAt,
        },
      });
      pushSheetEntry(get, set, sheetId, snapshotSheet(sheet), snapshotSheet(updated));
    },

    moveRow: (sheetId, rowId, direction) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId ? moveRow(sheet, rowId, direction) : sheet,
          ),
          updatedAt: Date.now(),
        },
      }));
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },
  } satisfies Partial<AppStoreState>;
}

export function createRowInsertionSlice(set: StoreSetter, get: StoreReader) {
  return {
    moveRowToIndex: (sheetId, rowId, targetIndex) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId ? moveRowToIndex(sheet, rowId, targetIndex) : sheet,
          ),
          updatedAt: Date.now(),
        },
      }));
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },

    duplicateRowInSheet: (sheetId, rowId) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId ? duplicateRow(sheet, rowId) : sheet,
          ),
          updatedAt: Date.now(),
        },
      }));
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },

    setSelectedRowIds: (rowIds) => set({ selectedRowIds: rowIds }),

    insertRowAfter: (sheetId, rowId) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId ? addRowAfter(sheet, rowId, get().dataTypeResolver) : sheet,
          ),
          updatedAt: Date.now(),
        },
      }));
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },

    insertRowBefore: (sheetId, rowId) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? insertRowBefore(sheet, rowId, get().dataTypeResolver)
              : sheet,
          ),
          updatedAt: Date.now(),
        },
      }));
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },
  } satisfies Partial<AppStoreState>;
}

export function createRowSelectionSlice(set: StoreSetter, get: StoreReader) {
  return {
    moveSelectedRows: (sheetId, direction) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined || get().selectedRowIds.length === 0) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => {
        const sheet = state.workspace.sheets.find((s) => s.sheetId === sheetId);
        if (sheet === undefined || state.selectedRowIds.length === 0) {
          return state;
        }
        const updated = moveRows(sheet, state.selectedRowIds, direction);
        return {
          workspace: {
            ...state.workspace,
            sheets: state.workspace.sheets.map((s) =>
              s.sheetId === sheetId ? updated : s,
            ),
            updatedAt: Date.now(),
          },
        };
      });
      const after = findSheetById(get().workspace, sheetId);
      // 批量移动到边界为 no-op（原引用不变），不产生撤销步骤。
      if (after !== undefined && after !== before) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },

    deleteSelectedRows: (sheetId) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined || get().selectedRowIds.length === 0) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => {
        const sheet = state.workspace.sheets.find((s) => s.sheetId === sheetId);
        if (sheet === undefined || state.selectedRowIds.length === 0) {
          return state;
        }
        const updated = deleteRows(sheet, state.selectedRowIds);
        const rowReadCompletions = { ...state.rowReadCompletions };
        for (const rowId of state.selectedRowIds) {
          delete rowReadCompletions[rowId];
        }
        return {
          rowReadCompletions,
          workspace: {
            ...state.workspace,
            sheets: state.workspace.sheets.map((s) =>
              s.sheetId === sheetId ? updated : s,
            ),
            updatedAt: Date.now(),
          },
          selectedRowIds: [],
        };
      });
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined && after !== before) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },
  } satisfies Partial<AppStoreState>;
}
