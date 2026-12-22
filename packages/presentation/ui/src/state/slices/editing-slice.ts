import { combineRadixScale } from "../../features/register-table/editing/type-split";
import { lookup } from "../../features/devices/state";
import { matchAddress } from "@mamep2026/register-table";
import {
  isTableDataTypeSupported,
  isBuiltinDataType,
  fail,
} from "@mamep2026/domain";
import {
  formatRegisterAddress,
  isFloatType,
  isUnixTimestampType,
  parseTimestampWords,
} from "@mamep2026/data-conversion";
import {
  commitAddress,
  commitCellText as commitCellTextUseCase,
  commitChildCellText as commitChildCellTextUseCase,
  retargetRowDataType,
  retargetScalarRow,
  rowTypeCountError,
  rowDataTypeError,
  setBitComment as setBitCommentUseCase,
  setBitName as setBitNameUseCase,
  setChildMeta as setChildMetaUseCase,
  setRegisterBit as setRegisterBitUseCase,
} from "@mamep2026/register-table";
import { snapshotSheet } from "@mamep2026/register-table";
import {
  applyCellCommit,
  applyCellValidation,
  applyRowEdit,
  applyTypeValidation,
} from "../../features/register-table/rows/row-result";
import type { AppStoreState, StoreSetter, StoreReader } from "../app-store-types";
import {
  findSheetById,
  pushSheetEntry,
  rowNotFoundError,
  addressAliasUnavailableError,
} from "../helpers/row-edit";

export function createAddressEditingSlice(set: StoreSetter, get: StoreReader) {
  return {
    commitRowAddressAlias: (rowId, aliasId, text) => {
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === rowId));
      const row = sheet?.rows.find((r) => r.rowId === rowId);
      if (row === undefined || sheet === undefined) {
        return fail(rowNotFoundError());
      }
      // 空输入与地址列一致：清除地址。
      if (text.trim() === "") return get().commitRowAddress(rowId, "");
      const handlers = get().addressAliasResolver(aliasId);
      if (handlers === null) return fail(addressAliasUnavailableError(aliasId));
      const parsed = handlers.parse(text, {
        bits: sheet.addressLayout?.bits ?? 16,
      });
      if (!parsed.ok) return parsed;
      // 先转成当前表进制的地址草稿，再复用地址提交的全部校验/撤销/错误语义。
      const draft = formatRegisterAddress(parsed.value, sheet.registerRadix, sheet.addressLayout);
      return get().commitRowAddress(rowId, draft);
    },

    commitRowAddress: (rowId, draft) => {
      // 按 rowId 在全部表中定位所属表，取该表的地址进制（每表独立）。
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === rowId));
      const row = sheet?.rows.find((r) => r.rowId === rowId);
      if (row === undefined || sheet === undefined) {
        return fail(rowNotFoundError());
      }
      const parsed = commitAddress(
        row,
        draft,
        sheet.registerRadix,
        sheet.addressLayout,
        get().dataTypeResolver,
      );
      const result = matchDeviceAddress(sheet, row, parsed, get);
      // Keep the floating-point selection aligned with the committed range.
      // Unsupported widths retain the type and use the existing validation error.
      if (result.ok && isFloatType(result.value.dataType)) {
        const dataType = combineRadixScale("float", "1", result.value.registerCount);
        if (dataType !== null) result.value = { ...result.value, dataType };
      }
      // §23 校验失败保留用户输入：draft 回写；成功时由 result.value 更新（归一化后的 draft）。
      const beforeSnapshot = result.ok ? snapshotSheet(sheet) : null;
      get().updateRow(rowId, (r) =>
        result.ok
          ? result.value
          : {
              ...r,
              addressDraft: draft,
              ...(sheet.addressLayout && { addressValue: null }),
              updatedAt: Date.now(),
            },
      );
      // 撤销入栈：地址提交成功才记录（校验失败不改编辑字段，不入栈）。
      if (result.ok && beforeSnapshot !== null) {
        const afterSheet = findSheetById(get().workspace, sheet.sheetId);
        if (afterSheet !== undefined) {
          pushSheetEntry(get, set, sheet.sheetId, beforeSnapshot, snapshotSheet(afterSheet));
        }
      }
      // 地址校验错误状态：失败记录（红框+Tooltip）、成功清除；不触碰三态状态点。
      set((state) => {
        const next = applyCellValidation(
          {
            rowResults: state.rowResults,
            rowDirty: state.rowDirty,
            rowSuccess: state.rowSuccess,
            cellValidationErrors: state.cellValidationErrors,
          },
          rowId,
          result,
        );
        // 范围长度 × 类型合法集校验：不匹配在类型列报错（禁止读写）。
        const withType = applyTypeValidation(
          next,
          rowId,
          result.ok
            ? rowTypeCountError(result.value, sheet.addressLayout, get().dataTypeResolver)
            : null,
        );
        if (result.ok && isUnixTimestampType(result.value.dataType)) {
          const key = `${rowId}:data`;
          const parsed =
            result.value.cellText === ""
              ? null
              : parseTimestampWords(result.value.cellText, result.value.registerCount);
          withType.cellValidationErrors = { ...withType.cellValidationErrors };
          if (parsed !== null && !parsed.ok) {
            withType.cellValidationErrors[key] = {
              messageKey: parsed.error.userMessageKey,
              detail: parsed.error.code,
            };
          } else {
            delete withType.cellValidationErrors[key];
          }
        }
        return {
          rowResults: withType.rowResults,
          rowDirty: withType.rowDirty,
          rowSuccess: withType.rowSuccess,
          cellValidationErrors: withType.cellValidationErrors,
        };
      });
      return result;
    },
  } satisfies Partial<AppStoreState>;
}

function matchDeviceAddress(
  sheet: import("@mamep2026/domain").RegisterSheet,
  row: import("@mamep2026/domain").RegisterRow,
  result: ReturnType<typeof commitAddress>,
  get: StoreReader,
): ReturnType<typeof commitAddress> {
  const index = lookup(sheet);
  if (
    result.ok &&
    index &&
    (result.value.addressValue?.value !== row.addressValue?.value ||
      result.value.registerCount !== row.registerCount)
  ) {
    try {
      result.value = matchAddress(
        sheet,
        row,
        result.value,
        index,
        get().dataTypeResolver,
      );
    } catch (error) {
      return fail({
        ...rowNotFoundError(),
        code: "DATA_INVALID_REGISTER_COUNT",
        userMessageKey: "errors.dataInvalidRegisterCount",
        technicalMessage: String(error),
      });
    }
  }

  return result;
}
export function createCellEditingSlice(set: StoreSetter, get: StoreReader) {
  return {
    commitCellText: (rowId, text) => {
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === rowId));
      const row = sheet?.rows.find((r) => r.rowId === rowId);
      if (row === undefined || sheet === undefined) {
        return {
          ok: false as const,
          error: {
            code: "ROW_NOT_FOUND",
            category: "validation" as const,
            severity: "error" as const,
            retryable: false,
            userMessageKey: "errors.rowNotFound",
            technicalMessage: "row not found",
          },
        };
      }
      const typeError = rowDataTypeError(
        sheet.type,
        row,
        get().dataTypeResolver,
        sheet.addressLayout,
      );
      const result =
        typeError === null
          ? commitCellTextUseCase(row, text, get().dataTypeResolver, sheet.addressLayout)
          : fail(typeError);
      // §23 校验失败保留用户输入：cellText 回写；成功时由 result.value 更新（原引用短路零更新）。
      get().updateRow(rowId, (r) =>
        result.ok ? result.value : { ...r, cellText: text, updatedAt: Date.now() },
      );
      // 校验结果 → 行状态：成功清校验错误并置编辑完成态；失败记录校验错误、清设备失败/成功态。
      // after 用规范化后的文本：输入等价形式（如 00AB 手输 00ab）不视为值变化。
      set((state) => {
        const next = applyCellCommit(
          {
            rowResults: state.rowResults,
            rowDirty: state.rowDirty,
            rowSuccess: state.rowSuccess,
            cellValidationErrors: state.cellValidationErrors,
          },
          rowId,
          row.cellText,
          result.ok ? result.value.cellText : text,
          result,
        );
        return {
          rowResults: next.rowResults,
          rowDirty: next.rowDirty,
          rowSuccess: next.rowSuccess,
          cellValidationErrors: next.cellValidationErrors,
        };
      });
      return result;
    },

    commitChildCellText: (parentRowId, index, text) => {
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === parentRowId));
      const row = sheet?.rows.find((r) => r.rowId === parentRowId);
      if (row === undefined || sheet === undefined) {
        return {
          ok: false as const,
          error: {
            code: "ROW_NOT_FOUND",
            category: "validation" as const,
            severity: "error" as const,
            retryable: false,
            userMessageKey: "errors.rowNotFound",
            technicalMessage: "row not found",
          },
        };
      }
      const typeError = rowDataTypeError(
        sheet.type,
        row,
        get().dataTypeResolver,
        sheet.addressLayout,
      );
      if (typeError !== null) return fail(typeError);
      const result = commitChildCellTextUseCase(row, index, text, get().dataTypeResolver);
      // 成功：回写父行（registerValues[i] + 重算 cellText）；失败：子行草稿回退（不写坏父行组合文本）。
      if (result.ok) {
        get().updateRow(parentRowId, (r) =>
          r.rowId === result.value.rowId ? result.value : r,
        );
      }
      return result;
    },
  } satisfies Partial<AppStoreState>;
}

export function createChildEditingSlice(set: StoreSetter, get: StoreReader) {
  return {
    setChildMeta: (parentRowId, index, patch) => {
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === parentRowId));
      const row = sheet?.rows.find((r) => r.rowId === parentRowId);
      if (row === undefined || sheet === undefined) return;
      if (
        patch.dataType !== undefined &&
        (!isBuiltinDataType(patch.dataType) ||
          rowDataTypeError(
            sheet.type,
            { dataType: patch.dataType, registerCount: 1 },
            get().dataTypeResolver,
          ) !== null)
      )
        return;
      const result = setChildMetaUseCase(row, index, patch);
      if (!result.ok) return;
      // 范围行子行元数据修改（可撤销，§24.4；Data/读值路径不经过此）。
      const before = snapshotSheet(sheet);
      get().updateRow(parentRowId, (r) =>
        r.rowId === result.value.rowId ? result.value : r,
      );
      const afterSheet = findSheetById(get().workspace, sheet.sheetId);
      if (afterSheet !== undefined) {
        pushSheetEntry(get, set, sheet.sheetId, before, snapshotSheet(afterSheet));
      }
    },

    setRegisterBitValue: (registerRowId, registerIndex, bit, value) => {
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === registerRowId));
      const row = sheet?.rows.find((r) => r.rowId === registerRowId);
      if (row === undefined) return;
      const result = setRegisterBitUseCase(row, registerIndex, bit, value, get().dataTypeResolver);
      if (!result.ok) return;
      // 位值=当前值变更（与 Data 编辑一致）：不入撤销栈、不写设备。
      get().updateRow(registerRowId, (r) =>
        r.rowId === result.value.rowId ? result.value : r,
      );
    },

    setBitComment: (parentRowId, registerIndex, bit, comment) => {
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === parentRowId));
      const row = sheet?.rows.find((r) => r.rowId === parentRowId);
      if (row === undefined || sheet === undefined) return;
      const result = setBitCommentUseCase(row, registerIndex, bit, comment);
      if (!result.ok) return;
      // 位注释=编辑字段（可撤销，§24.4）。
      const before = snapshotSheet(sheet);
      get().updateRow(parentRowId, (r) =>
        r.rowId === result.value.rowId ? result.value : r,
      );
      const afterSheet = findSheetById(get().workspace, sheet.sheetId);
      if (afterSheet !== undefined) {
        pushSheetEntry(get, set, sheet.sheetId, before, snapshotSheet(afterSheet));
      }
    },
  } satisfies Partial<AppStoreState>;
}

export function createBitNamesSlice(set: StoreSetter, get: StoreReader) {
  return {
    setBitName: (parentRowId, registerIndex, bit, name) => {
      const sheets = get().workspace.sheets;
      const sheet = sheets.find((s) => s.rows.some((r) => r.rowId === parentRowId));
      const row = sheet?.rows.find((r) => r.rowId === parentRowId);
      if (row === undefined || sheet === undefined) return;
      const result = setBitNameUseCase(row, registerIndex, bit, name);
      if (!result.ok) return;
      // 位名称=编辑字段（可撤销，与位注释一致）。
      const before = snapshotSheet(sheet);
      get().updateRow(parentRowId, (r) =>
        r.rowId === result.value.rowId ? result.value : r,
      );
      const afterSheet = findSheetById(get().workspace, sheet.sheetId);
      if (afterSheet !== undefined) {
        pushSheetEntry(get, set, sheet.sheetId, before, snapshotSheet(afterSheet));
      }
    },
  } satisfies Partial<AppStoreState>;
}

export function createRowTypeSlice(set: StoreSetter, get: StoreReader) {
  return {
    setRowDataType: (rowId, dataType) => {
      const state = get();
      const sheet = state.workspace.sheets.find((s) => s.rows.some((r) => r.rowId === rowId));
      const currentRow = sheet?.rows.find((r) => r.rowId === rowId);
      if (currentRow === undefined || sheet === undefined) return;
      const options = sheet.addressLayout?.scalarTypes;
      if (options && !options.some((option) => option.type === dataType)) return;
      // Explicit Bool repair may keep an invalid range; all other selections require a valid width.
      if (
        !options &&
        (!isTableDataTypeSupported(sheet.type, dataType) ||
          !state.dataTypeResolver.isKnown(dataType) ||
          (dataType !== "bool" &&
            !state.dataTypeResolver.isValidRegisterCount(dataType, currentRow.registerCount)))
      )
        return;
      const beforeSnapshot = snapshotSheet(sheet);
      // Type/Scale 切换即时刷新显示文本：按旧 Type 解析当前文本 → 新 Type 格式化写回；
      // 原始值不变、绝不按新进制重解释；解析失败/空文本保留原文。不算编辑（不置脏标记/完成态）。
      get().updateRow(rowId, (row) => {
        return options && sheet.addressLayout
          ? retargetScalarRow(row, dataType, sheet.addressLayout, get().dataTypeResolver)
          : retargetRowDataType(row, dataType, get().dataTypeResolver);
      });
      // 撤销入栈：Type 修改（可撤销，§24.4）。
      const afterSheet = findSheetById(get().workspace, sheet.sheetId);
      if (afterSheet !== undefined) {
        pushSheetEntry(get, set, sheet.sheetId, beforeSnapshot, snapshotSheet(afterSheet));
      }
      // 范围长度 × 类型合法集校验：类型切换后按当前 registerCount 重算类型列错误。
      const sheets = get().workspace.sheets;
      const row = sheets.flatMap((sh) => sh.rows).find((r) => r.rowId === rowId);
      if (row === undefined) return;
      set((state) => {
        const next = applyTypeValidation(
          { ...state, cellValidationErrors: state.cellValidationErrors },
          rowId,
          rowTypeCountError(row, sheet.addressLayout, get().dataTypeResolver),
        );
        return { cellValidationErrors: next.cellValidationErrors };
      });
    },
  } satisfies Partial<AppStoreState>;
}

export function createEditResultsSlice(set: StoreSetter) {
  return {
    recordRowEdit: (rowId, before, after) =>
      set((state) => {
        const next = applyRowEdit(
          {
            rowResults: state.rowResults,
            rowDirty: state.rowDirty,
            rowSuccess: state.rowSuccess,
            cellValidationErrors: state.cellValidationErrors,
          },
          rowId,
          before,
          after,
        );
        if (
          next.rowResults === state.rowResults &&
          next.rowDirty === state.rowDirty &&
          next.rowSuccess === state.rowSuccess
        ) {
          return state;
        }
        return {
          rowResults: next.rowResults,
          rowDirty: next.rowDirty,
          rowSuccess: next.rowSuccess,
        };
      }),
  } satisfies Partial<AppStoreState>;
}
