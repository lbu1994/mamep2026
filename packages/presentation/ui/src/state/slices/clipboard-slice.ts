import { sameDevice } from "@mamep2026/domain";
import { lookup } from "../../features/devices/state";
import {
  copyRowsToClipboard,
  cutRowsFromSheet,
  decodeClipboardCsv,
  encodeClipboardCsv,
  pasteClipboardRows,
  type ClipboardIssue,
  type RowClipboardData,
} from "@mamep2026/register-table";
import { snapshotSheet } from "@mamep2026/register-table";
import { hasPlatformCapability } from "../../host/host-contracts";
import type { AppStoreState, StoreSetter, StoreReader } from "../app-store-types";
import { findSheetById, pushSheetEntry } from "../helpers/row-edit";

export function createClipboardSlice(set: StoreSetter, get: StoreReader) {
  return {
    copySelectedRows: (sheetId) => {
      const state = get();
      const sheet = state.workspace.sheets.find((s) => s.sheetId === sheetId);
      if (sheet === undefined || state.selectedRowIds.length === 0) return;
      const payload = copyRowsToClipboard(sheet, state.selectedRowIds);
      const host = state.host;
      const canWrite = host !== null && hasPlatformCapability(host.capabilities, "clipboard");
      set({
        clipboardPayload: payload,
        clipboardSourceSheetType: sheet.type,
        clipboardWriteStatus: canWrite ? "pending" : "failed",
      });
      if (canWrite) {
        void host
          .copyTextToClipboard(encodeClipboardCsv(payload, sheet.addressLayout))
          .then((result) => {
            // An older write must not change the status of a newer row block.
            if (get().clipboardPayload === payload) {
              set({ clipboardWriteStatus: result.ok ? "succeeded" : "failed" });
            }
            if (!result.ok) {
              get().appendMessage({
                timestamp: Date.now(),
                level: "warning",
                messageKey: "messages.clipboardWriteFailed",
                params: { detail: result.error.code },
                detail: result.error.code,
              });
            }
          });
      }
    },

    cutSelectedRows: (sheetId) => {
      const state = get();
      const sheet = state.workspace.sheets.find((s) => s.sheetId === sheetId);
      if (sheet === undefined || state.selectedRowIds.length === 0) return;
      const beforeSnapshot = snapshotSheet(sheet);
      const { sheet: updated, payload } = cutRowsFromSheet(sheet, state.selectedRowIds);
      const host = state.host;
      const canWrite = host !== null && hasPlatformCapability(host.capabilities, "clipboard");
      set({
        workspace: {
          ...state.workspace,
          sheets: state.workspace.sheets.map((s) =>
            s.sheetId === sheetId ? updated : s,
          ),
          updatedAt: Date.now(),
        },
        clipboardPayload: payload,
        clipboardSourceSheetType: sheet.type,
        clipboardWriteStatus: canWrite ? "pending" : "failed",
        selectedRowIds: [],
      });
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined && after !== sheet) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
      if (canWrite) {
        void host
          .copyTextToClipboard(encodeClipboardCsv(payload, sheet.addressLayout))
          .then((result) => {
            // Copy and cut share the same system clipboard fallback rule.
            if (get().clipboardPayload === payload) {
              set({ clipboardWriteStatus: result.ok ? "succeeded" : "failed" });
            }
            if (!result.ok) {
              get().appendMessage({
                timestamp: Date.now(),
                level: "warning",
                messageKey: "messages.clipboardWriteFailed",
                params: { detail: result.error.code },
                detail: result.error.code,
              });
            }
          });
      }
    },
  } satisfies Partial<AppStoreState>;
}

export function createPasteSlice(set: StoreSetter, get: StoreReader) {
  return {
    pasteRows: async (sheetId, beforeRowId) => {
      const state = get();
      const sheet = state.workspace.sheets.find((s) => s.sheetId === sheetId);
      if (sheet === undefined) return;
      // 跨类型粘贴被拒：不同类型表之间不可复制粘贴；外部 CSV（无来源）不限制。
      if (
        state.clipboardSourceSheetType !== null &&
        state.clipboardSourceSheetType !== sheet.type &&
        !sameDevice(state.clipboardPayload?.[0]?.linked?.device, sheet.device)
      ) {
        get().appendMessage({
          timestamp: Date.now(),
          level: "warning",
          messageKey: "messages.clipboardTypeMismatch",
          params: {},
          detail: null,
        });
        return;
      }
      let payload: RowClipboardData[] | null = null;
      let issues: ClipboardIssue[] = [];
      const host = state.host;
      // A pending or failed write leaves old system text. Paste the current
      // application block until its system write succeeds.
      if (
        host !== null &&
        hasPlatformCapability(host.capabilities, "clipboard") &&
        state.clipboardWriteStatus !== "pending" &&
        state.clipboardWriteStatus !== "failed"
      ) {
        const readResult = await host.readTextFromClipboard();
        if (readResult.ok && readResult.value !== null) {
          const decoded = decodeClipboardCsv(
            readResult.value,
            get().dataTypeResolver.list(),
            sheet.addressLayout,
            get().dataTypeResolver,
          );
          const local = state.clipboardPayload;
          payload =
            local?.some((row) => row.linked) &&
            encodeClipboardCsv(local, sheet.addressLayout).replaceAll(
              "\r",
              "",
            ) === readResult.value.replaceAll("\r", "")
              ? local
              : decoded.rows;
          issues = decoded.issues;
        }
      }
      if (payload === null || payload.length === 0) {
        payload = state.clipboardPayload;
      }
      if (payload === null || payload.length === 0) return;
      const current = get();
      const target = findSheetById(current.workspace, sheetId);
      if (
        !target ||
        current.workspace.workspaceId !== state.workspace.workspaceId ||
        (beforeRowId !== null && !target.rows.some((row) => row.rowId === beforeRowId))
      )
        return;
      const beforeSnapshot = snapshotSheet(target);
      const { sheet: updated, issues: pasteIssues } = pasteClipboardRows(
        target,
        beforeRowId,
        payload,
        target.registerRadix,
        // Data 文本按行 Type 规范化：插件类型经注入 resolver。
        get().dataTypeResolver,
        lookup(target),
      );
      const allIssues = [...issues, ...pasteIssues];
      set({
        workspace: {
          ...current.workspace,
          sheets: current.workspace.sheets.map((s) =>
            s.sheetId === sheetId ? updated : s,
          ),
          updatedAt: Date.now(),
        },
      });
      const after = findSheetById(get().workspace, sheetId);
      if (after !== undefined && after !== target) {
        pushSheetEntry(get, set, sheetId, beforeSnapshot, snapshotSheet(after));
      }
      if (allIssues.length > 0) {
        get().appendMessage({
          timestamp: Date.now(),
          level: "warning",
          messageKey: "messages.pasteIssues",
          params: { count: allIssues.length },
          detail: null,
        });
      }
    },
  } satisfies Partial<AppStoreState>;
}
