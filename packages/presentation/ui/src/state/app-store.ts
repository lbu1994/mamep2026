/** One Zustand store owns persisted workspace data and transient session and UI state. */
import { requestRouteForSheet } from "../host/request-route";
import type { Workspace } from "@mamep2026/domain";
import type { Result } from "@mamep2026/domain";
import { createDataTypeResolver } from "@mamep2026/data-conversion";
import { rowDataTypeError } from "@mamep2026/register-table";
import { create } from "zustand";
import { createEmptyRowStatusState } from "../features/register-table/rows/row-result";
import { createNamedWorkspace } from "../features/sheet/sheet-naming";
import type { WorkspaceImportPreview, AppStoreState } from "./app-store-types";
import {
  createTraceWindowsSlice,
  createTraceBindingSlice,
  createTracePlaybackSlice,
  createTraceSamplesSlice,
} from "./slices/trace-slice";
import { createConnectionSlice, createSettingsSlice } from "./slices/connection-slice";
import {
  createWorkspaceSlice,
  createPluginSheetsSlice,
  createPreferencesSlice,
  createLayoutSlice,
} from "./slices/workspace-slice";
import { createRegisterCsvSlice } from "./slices/register-csv";
import { createHistorySlice } from "./slices/history-slice";
import {
  createRowFieldsSlice,
  createRowOrderSlice,
  createRowInsertionSlice,
  createRowSelectionSlice,
} from "./slices/row-slice";
import { createPollingSlice, createReadResultsSlice } from "./slices/polling-slice";
import {
  createAddressEditingSlice,
  createCellEditingSlice,
  createChildEditingSlice,
  createBitNamesSlice,
  createRowTypeSlice,
  createEditResultsSlice,
} from "./slices/editing-slice";
import { createClipboardSlice, createPasteSlice } from "./slices/clipboard-slice";
import {
  createSheetCreationSlice,
  createSheetVisibilitySlice,
  createCloseSheetsSlice,
  createSheetOrderSlice,
  createSheetSettingsSlice,
  createColumnLayoutSlice,
} from "./slices/sheet-slice";
import { createLogSlice } from "./slices/log-slice";
export {
  type BufferSizeOption,
  type TraceWindowSample,
  type TraceWindowModel,
  type WorkspaceImportPreview,
  type HostStatus,
  type AppStoreState,
} from "./app-store-types";

export const useAppStore = create<AppStoreState>()((set, get) => ({
  host: null,
  workspace: createNamedWorkspace(),
  loaded: false,
  hostStatus: "ready",
  connectionState: "disconnected",
  activeSheetId: null,
  connectionModalOpen: false,
  selectedSerialHandle: null,
  selectedSerialPortId: null,
  connectError: null,
  settingsModalOpen: false,
  helpModalOpen: false,
  pendingDeleteSheetId: null,
  pendingBulkClose: null,
  theme: "light",
  systemTheme: "light",
  themePrimary: null,
  themeColorSeed: null,
  pluginsReady: false,
  themeConfig: null,
  // 缺省仅内置；App.tsx 装配插件 dataType 运行时后 setDataTypeResolver 替换。
  dataTypeResolver: createDataTypeResolver(),
  // 缺省无别名；App.tsx 装配插件 addressAlias 注册面后替换。
  addressAliasResolver: () => null,
  saveStatus: "idle",
  workspaceRecovery: null,
  undoStack: [],
  redoStack: [],
  messages: [],
  unreadPanelError: null,
  commLogAutoScroll: true,
  commLog: [],
  traceWindows: {},
  traceWindowOrder: [],
  traceFocusRequest: null,
  pollingKeys: {},
  pollingOutcomes: {},
  rowReadCompletions: {},
  selectedRowIds: [],
  clipboardPayload: null,
  clipboardWriteStatus: null,
  clipboardSourceSheetType: null,
  workspaceImportDraft: null,
  workspaceImportParser: null,
  ...createEmptyRowStatusState(),

  ...createWorkspaceSlice(set, get),
  ...createPluginSheetsSlice(set, get),
  ...createConnectionSlice(set),
  ...createPreferencesSlice(set),
  ...createHistorySlice(set, get),
  ...createSettingsSlice(set),
  ...createLayoutSlice(set),
  ...createRowFieldsSlice(set, get),
  ...createPollingSlice(set, get),
  ...createAddressEditingSlice(set, get),
  ...createCellEditingSlice(set, get),
  ...createChildEditingSlice(set, get),
  ...createBitNamesSlice(set, get),
  ...createRowOrderSlice(set, get),
  ...createRowInsertionSlice(set, get),
  ...createRowSelectionSlice(set, get),
  ...createClipboardSlice(set, get),
  ...createPasteSlice(set, get),
  ...createRegisterCsvSlice(set, get),
  ...createSheetCreationSlice(set, get),
  ...createSheetVisibilitySlice(set, get),
  ...createCloseSheetsSlice(set),
  ...createSheetOrderSlice(set, get),
  ...createRowTypeSlice(set, get),
  ...createSheetSettingsSlice(set, get),
  ...createColumnLayoutSlice(set),
  ...createTraceWindowsSlice(set),
  ...createTraceBindingSlice(set, get),
  ...createTracePlaybackSlice(set),
  ...createTraceSamplesSlice(set),
  ...createLogSlice(set),
  ...createReadResultsSlice(set),
  ...createEditResultsSlice(set),
}));

export interface TraceAverageStats {
  sampleCount: number;
  firstNo: number;
  lastNo: number;
}

/** 工作区导入草稿：解析通过待确认的完整工作区 + 预览摘要。 */
export interface WorkspaceImportDraft {
  workspace: Workspace;
  preview: WorkspaceImportPreview;
}

export interface WorkspaceImportApplyOptions {
  /** 表格提交后下一帧再关闭确认框，避免大表替换与 Modal 卸载挤在同一 commit。 */
  deferDraftClear?: boolean;
}

/**
 * 原始 JSON 文本导入解析器。生产组合根注入 Worker 实现；UI 包不直接依赖
 * platform-web，测试/无注回退由 workspace-transfer 在本地执行。
 */
export type WorkspaceImportParser = (
  text: string,
  signal: AbortSignal,
) => Promise<Result<Workspace>>;

// Invalidate synchronously, before React effects or delayed IPC delivery can run.
useAppStore.subscribe((state, previous) => {
  if (
    state.workspace === previous.workspace &&
    state.host === previous.host &&
    state.connectionState === previous.connectionState &&
    state.dataTypeResolver === previous.dataTypeResolver
  )
    return;
  for (const windowModel of Object.values(state.traceWindows)) {
    const rowId = windowModel.rowId;
    const sheet = state.workspace.sheets.find((sheet) =>
      sheet.rows.some((row) => row.rowId === rowId),
    );
    const row = sheet?.rows.find((row) => row.rowId === rowId);
    if (row === undefined || sheet?.open === false) {
      state.closeTraceWindow(rowId);
      continue;
    }
    const binding = windowModel.binding;
    if (binding === null) continue;
    const route =
      sheet !== undefined && state.host !== null ? requestRouteForSheet(state.host, sheet) : null;
    if (
      state.host !== previous.host ||
      state.connectionState !== previous.connectionState ||
      sheet?.sheetId !== binding.sheetId ||
      row.addressValue?.value !== binding.address ||
      row.registerCount !== binding.quantity ||
      row.dataType !== binding.dataType ||
      (sheet !== undefined &&
        rowDataTypeError(sheet.type, row, state.dataTypeResolver, sheet.addressLayout) !== null) ||
      route?.protocol !== binding.route.protocol ||
      route.unitAddress !== binding.route.unitAddress ||
      JSON.stringify(route.addressTransform) !== JSON.stringify(binding.route.addressTransform)
    ) {
      previous.host?.traceStop(rowId);
      state.invalidateTrace(rowId);
    }
  }
});
