import {protectTraces} from "../../features/trace/studio/protection";
import { createRegisterSheet, newRowId } from "@mamep2026/domain";
import { pushEntry, snapshotSheet } from "@mamep2026/register-table";
import {
  copySheetName,
  createNamedSheet,
  initializeSheetNameCounters,
} from "../../features/sheet/sheet-naming";
import type { AppStoreState, StoreSetter, StoreReader } from "../app-store-types";
import { findSheetById, pushSheetEntry, pushReorderEntry } from "../helpers/row-edit";
import { removeSheetFromWorkspace } from "../helpers/workspace-snapshot";

export function createSheetCreationSlice(set: StoreSetter, get: StoreReader) {
  return {
    addSheet: (type, englishTitle, addressLayout) => {
      const beforeSheets = get().workspace.sheets;
      set((state) => {
        const { sheet, workspace } = createNamedSheet(state.workspace, type, englishTitle);
        if (addressLayout) sheet.addressLayout = addressLayout;
        const firstType = addressLayout?.scalarTypes?.[0]?.type;
        const defaultType = firstType ?? addressLayout?.defaultDataType;
        if (defaultType !== undefined) {
          if (firstType !== undefined) sheet.registerRadix = "hex";
          sheet.rows = sheet.rows.map((row) => ({
            ...row,
            dataType: defaultType,
            ...(firstType === undefined
              ? {}
              : {
                  registerCount: get().dataTypeResolver.unitCount(firstType) ?? 1,
                }),
          }));
        }
        return {
          workspace: {
            ...workspace,
            sheets: [...state.workspace.sheets, sheet],
            activeSheetId: sheet.sheetId,
            updatedAt: Date.now(),
          },
          activeSheetId: sheet.sheetId,
        };
      });
      // 入栈：before=null（编辑前表不存在），after=新表快照。
      const newSheet = get().workspace.sheets.find(
        (s) => !beforeSheets.some((b) => b.sheetId === s.sheetId),
      );
      if (newSheet !== undefined) {
        pushSheetEntry(get, set, newSheet.sheetId, null, snapshotSheet(newSheet));
      }
    },

    renameSheet: (sheetId, name) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: initializeSheetNameCounters({
          ...initializeSheetNameCounters(state.workspace),
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId ? { ...sheet, name } : sheet,
          ),
          updatedAt: Date.now(),
        }),
      }));
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
    },
  } satisfies Partial<AppStoreState>;
}

export function createSheetVisibilitySlice(set: StoreSetter, get: StoreReader) {
  return {
    closeSheet: (sheetId) =>
      set((state) => {
        const target = state.workspace.sheets.find((sheet) => sheet.sheetId === sheetId);
        // 目标不存在或已处于关闭状态：无副作用。
        if (target === undefined || target.open === false) {
          return state;
        }
        const sheets = state.workspace.sheets.map((sheet) =>
          sheet.sheetId === sheetId ? { ...sheet, open: false, updatedAt: Date.now() } : sheet,
        );
        // 若关闭的是当前活动表，激活下一个仍打开的表；全部关闭时置空。
        const currentActive = state.activeSheetId ?? state.workspace.activeSheetId;
        const nextActive =
          currentActive === sheetId
            ? (sheets.find((sheet) => sheet.open)?.sheetId ?? null)
            : currentActive;
        return {
          workspace: {
            ...state.workspace,
            sheets,
            activeSheetId: nextActive,
            updatedAt: Date.now(),
          },
          activeSheetId: nextActive,
        };
      }),

    openSheet: (sheetId) =>
      set((state) => {
        const target = state.workspace.sheets.find((sheet) => sheet.sheetId === sheetId);
        if (target === undefined) return state;
        // 已打开的表：仅切换为活动表（与 setActiveSheetId 一致，不触发自动保存）。
        if (target.open) {
          return {
            activeSheetId: sheetId,
            workspace: { ...state.workspace, activeSheetId: sheetId },
          };
        }
        const sheets = state.workspace.sheets.map((sheet) =>
          sheet.sheetId === sheetId ? { ...sheet, open: true, updatedAt: Date.now() } : sheet,
        );
        return {
          workspace: {
            ...state.workspace,
            sheets,
            activeSheetId: sheetId,
            updatedAt: Date.now(),
          },
          activeSheetId: sheetId,
        };
      }),

    deleteSheet: (sheetId) => {
      if(protectTraces(sheetId,()=>get().deleteSheet(sheetId)))return;
      const state = get();
      const before = findSheetById(state.workspace, sheetId);
      if (before === undefined) return;
      const removed = removeSheetFromWorkspace(state.workspace, sheetId);
      const history = pushEntry(
        { undoStack: state.undoStack, redoStack: state.redoStack },
        {
          kind: "sheet",
          sheetId,
          before: snapshotSheet(before),
          after: null,
          removal: removed.removal,
        },
      );
      // Publish deletion, selection and history as one state change.
      const rowReadCompletions = { ...state.rowReadCompletions };
      for (const row of before.rows) delete rowReadCompletions[row.rowId];
      set({
        rowReadCompletions,
        workspace: removed.workspace,
        activeSheetId: removed.activeSheetId,
        ...history,
      });
    },
  } satisfies Partial<AppStoreState>;
}

export function createCloseSheetsSlice(set: StoreSetter) {
  return {
    closeOtherSheets: (sheetId) =>
      set((state) => {
        const target = state.workspace.sheets.find((sheet) => sheet.sheetId === sheetId);
        // 目标不存在或已是唯一表：无副作用（不触发保存/轮询同步）。
        if (target === undefined || state.workspace.sheets.length <= 1) {
          return state;
        }
        const sheets = state.workspace.sheets.map((sheet) =>
          sheet.sheetId === sheetId ? { ...sheet, open: true } : { ...sheet, open: false },
        );
        return {
          workspace: {
            ...state.workspace,
            sheets,
            activeSheetId: sheetId,
            updatedAt: Date.now(),
          },
          activeSheetId: sheetId,
        };
      }),

    closeSheetsToLeft: (sheetId, visibleSheetIds) =>
      set((state) => {
        const index = state.workspace.sheets.findIndex((sheet) => sheet.sheetId === sheetId);
        const visible = new Set(visibleSheetIds);
        if (
          index <= 0 ||
          !state.workspace.sheets
            .slice(0, index)
            .some((sheet) => sheet.open && visible.has(sheet.sheetId))
        )
          return state;
        const sheets = state.workspace.sheets.map((sheet, i) => {
          if (i < index && sheet.open && visible.has(sheet.sheetId))
            return { ...sheet, open: false };
          if (i === index && !sheet.open) return { ...sheet, open: true };
          return sheet;
        });
        return {
          workspace: {
            ...state.workspace,
            sheets,
            activeSheetId: sheetId,
            updatedAt: Date.now(),
          },
          activeSheetId: sheetId,
        };
      }),

    closeSheetsToRight: (sheetId) =>
      set((state) => {
        const index = state.workspace.sheets.findIndex((sheet) => sheet.sheetId === sheetId);
        // 目标不存在或已是末位表：无副作用。
        if (index === -1 || index === state.workspace.sheets.length - 1) {
          return state;
        }
        const sheets = state.workspace.sheets.map((sheet, i) =>
          i > index ? { ...sheet, open: false } : sheet,
        );
        return {
          workspace: {
            ...state.workspace,
            sheets,
            activeSheetId: sheetId,
            updatedAt: Date.now(),
          },
          activeSheetId: sheetId,
        };
      }),
  } satisfies Partial<AppStoreState>;
}

export function createSheetOrderSlice(set: StoreSetter, get: StoreReader) {
  return {
    duplicateSheet: (sheetId) => {
      const beforeSheets = get().workspace.sheets;
      set((state) => {
        const sourceIndex = state.workspace.sheets.findIndex((sheet) => sheet.sheetId === sheetId);
        const source = state.workspace.sheets[sourceIndex];
        if (source === undefined) return state;
        const copy = createRegisterSheet(
          copySheetName(state.workspace, source.name),
          sourceIndex + 1,
          source.type,
        );
        // 副本继承源表的 Register 地址进制、列宽与列顺序（结构偏好随复制保留）。
        copy.registerRadix = source.registerRadix;
        copy.addressLayout = source.addressLayout;
        copy.columnWidths = { ...source.columnWidths };
        copy.columnOrder = source.columnOrder === null ? null : [...source.columnOrder];
        copy.rows = source.rows.map((row) => ({
          ...row,
          rowId: newRowId(),
          pollingEnabled: false,
        }));
        const sheets = [...state.workspace.sheets];
        sheets.splice(sourceIndex + 1, 0, copy);
        const reordered = sheets.map((sheet, index) => ({
          ...sheet,
          order: index,
        }));
        return {
          workspace: {
            ...state.workspace,
            sheets: reordered,
            activeSheetId: copy.sheetId,
            updatedAt: Date.now(),
          },
          activeSheetId: copy.sheetId,
        };
      });
      // 入栈：before=null（副本表编辑前不存在），after=副本表快照。
      const copySheet = get().workspace.sheets.find(
        (s) => !beforeSheets.some((b) => b.sheetId === s.sheetId),
      );
      if (copySheet !== undefined) {
        pushSheetEntry(get, set, copySheet.sheetId, null, snapshotSheet(copySheet));
      }
    },

    moveSheetTo: (sheetId, toIndex) => {
      const beforeIds = get().workspace.sheets.map((s) => s.sheetId);
      set((state) => {
        const fromIndex = state.workspace.sheets.findIndex((sheet) => sheet.sheetId === sheetId);
        if (fromIndex === -1 || fromIndex === toIndex) return state;
        const sheets = [...state.workspace.sheets];
        const [moved] = sheets.splice(fromIndex, 1);
        if (moved === undefined) return state;
        const clamp = Math.max(0, Math.min(toIndex, sheets.length));
        sheets.splice(clamp, 0, moved);
        const reordered = sheets.map((sheet, index) => ({
          ...sheet,
          order: index,
        }));
        return {
          workspace: {
            ...state.workspace,
            sheets: reordered,
            updatedAt: Date.now(),
          },
        };
      });
      const afterIds = get().workspace.sheets.map((s) => s.sheetId);
      if (JSON.stringify(beforeIds) !== JSON.stringify(afterIds)) {
        pushReorderEntry(get, set, beforeIds, afterIds);
      }
    },
  } satisfies Partial<AppStoreState>;
}

export function createSheetSettingsSlice(set: StoreSetter, get: StoreReader) {
  return {
    setSheetRegisterRadix: (sheetId, radix) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined || before.addressLayout?.scalarTypes) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? { ...sheet, registerRadix: radix, updatedAt: Date.now() }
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

    setSheetSlaveAddress: (sheetId, slave) => {
      if (!Number.isInteger(slave) || slave < 0 || slave > 255) return;
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined || before.slaveAddress === slave) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? { ...sheet, slaveAddress: slave, updatedAt: Date.now() }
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

    setSheetWriteVerify: (sheetId, settings) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? { ...sheet, writeVerify: settings, updatedAt: Date.now() }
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

    setSheetAddressTransform: (sheetId, config) => {
      const before = findSheetById(get().workspace, sheetId);
      if (before === undefined) return;
      const beforeSnapshot = snapshotSheet(before);
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? { ...sheet, addressTransform: config, updatedAt: Date.now() }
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

export function createColumnLayoutSlice(set: StoreSetter) {
  return {
    setSheetColumnWidths: (sheetId, widths) =>
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? { ...sheet, columnWidths: widths, updatedAt: Date.now() }
              : sheet,
          ),
          updatedAt: Date.now(),
        },
      })),

    setSheetColumnOrder: (sheetId, order) =>
      set((state) => ({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((sheet) =>
            sheet.sheetId === sheetId
              ? { ...sheet, columnOrder: order, updatedAt: Date.now() }
              : sheet,
          ),
          updatedAt: Date.now(),
        },
      })),
  } satisfies Partial<AppStoreState>;
}
