import {useProtection, protectTraces} from "../../features/trace/studio/protection";
import { useToolWindows } from "../../features/plugin/tool-windows";
import { resolveTheme, type RowId, type SheetId } from "@mamep2026/domain";
import type { RegisterAddressLayout } from "@mamep2026/domain";
import { applyLanguage } from "../../i18n";
import { initializeSheetNameCounters } from "../../features/sheet/sheet-naming";
import type { AppStoreState, StoreSetter, StoreReader } from "../app-store-types";
import { fixActiveSheetId } from "../helpers/workspace-snapshot";

export function createWorkspaceSlice(set: StoreSetter, get: StoreReader) {
  return {
    setHost: (host) => set({ host }),
    setHostStatus: (hostStatus) => set({ hostStatus }),
    setDataTypeResolver: (dataTypeResolver) => set({ dataTypeResolver }),
    setAddressAliasResolver: (addressAliasResolver) => set({ addressAliasResolver }),
    setWorkspaceImportDraft: (workspaceImportDraft) => set({ workspaceImportDraft }),
    setWorkspaceImportParser: (workspaceImportParser) => set({ workspaceImportParser }),
    applyWorkspaceImport: (expectedDraft, options) => {
      const draft = get().workspaceImportDraft;
      if (draft === null) return;
      if (expectedDraft !== undefined && draft !== expectedDraft) return;
      // 导入语义对齐 setWorkspace：恢复语言/主题偏好 + 清空撤销栈。
      // 持久化由 App 层 workspace 变更订阅（scheduleSave）自动触发，无需手动保存。
      if(protectTraces(undefined,()=>get().applyWorkspaceImport(draft,options)))return;
      get().setWorkspace(draft.workspace);
      if (options?.deferDraftClear !== true) {
        set({ workspaceImportDraft: null });
      }
    },
    setWorkspace: (workspace) => {
      useToolWindows.getState().resetWorkspace();
      useProtection.setState((state) => ({ epoch: state.epoch + 1 }));
      workspace = initializeSheetNameCounters(workspace);
      // 加载/重置工作区时恢复持久化的语言偏好（刷新后保持上次选择）。
      applyLanguage(workspace.preferences.language);
      // 失效指向兜底：仅在确有修正时新建对象（否则不产生多余的自动保存）。
      const correctedActiveSheetId = fixActiveSheetId(workspace.sheets, workspace.activeSheetId);
      const nextWorkspace =
        correctedActiveSheetId === workspace.activeSheetId
          ? workspace
          : { ...workspace, activeSheetId: correctedActiveSheetId };
      set((state) => ({
        workspace: nextWorkspace,
        // 会话态活动表让位给新加载的工作区（否则导入后可能残留指向旧表的 id）。
        activeSheetId: null,
        // 加载工作区时回填持久化的主题，避免刷新后恒为浅色。
        theme: resolveTheme(workspace.preferences.theme, state.systemTheme),
        // 加载工作区时回填用户自定义主题主色（null=默认品牌蓝）。
        themePrimary: workspace.preferences.themePrimary ?? null,
        // 加载/重置工作区后撤销历史无意义（新上下文），清空（会话状态不持久化，§24.4）。
        undoStack: [],
        redoStack: [],
        pollingOutcomes: {},
        rowReadCompletions: {},
      }));
      get().reconcilePluginSheets();
    },
  } satisfies Partial<AppStoreState>;
}

export function createPluginSheetsSlice(set: StoreSetter, get: StoreReader) {
  return {
    unavailablePluginSheetIds: new Set(),
    reconcilePluginSheets: () => {
      const state = get();
      const registry = state.host?.pluginRegistry;
      if (!registry || !state.pluginsReady || !state.loaded) return;
      const transforms = registry.getContributions<{ id: string }>("addressTransforms");
      const tables = registry.getContributions<{
        id: string;
        addressLayout?: RegisterAddressLayout;
      }>("tableTypes");
      const stopped = new Set<RowId>();
      const unavailable = new Set<SheetId>();
      let changed = false;
      const sheets = state.workspace.sheets.flatMap((sheet) => {
        const status = registry.storedSheetStatus(sheet, (value) => structuredClone(value));
        const transformMissing =
          sheet.addressTransform?.enabled &&
          !transforms.some(({ payload }) => payload.id === sheet.addressTransform?.transformId);
        if (status === "available" && !transformMissing) {
          const layout = tables.find(
            ({ pluginId, payload }) => sheet.type === `${pluginId}:${payload.id}`,
          )?.payload.addressLayout;
          const firstType = layout?.scalarTypes?.[0]?.type;
          if (
            !layout ||
            !firstType ||
            (sheet.registerRadix === "hex" &&
              JSON.stringify(sheet.addressLayout) === JSON.stringify(layout))
          )
            return [sheet];
          changed = true;
          const previousDefault = sheet.addressLayout?.scalarTypes?.[0]?.type ?? "hex";
          return [
            {
              ...sheet,
              addressLayout: layout,
              registerRadix: "hex" as const,
              rows: sheet.rows.map((row) => {
                const untouched =
                  !row.addressDraft &&
                  !row.addressValue &&
                  !row.name &&
                  !row.comment &&
                  !row.cellText &&
                  !row.registerValues &&
                  !row.registers &&
                  !row.bitNames &&
                  !row.bitComments &&
                  row.createdAt === row.updatedAt &&
                  row.dataType === previousDefault &&
                  (!previousDefault.includes(":") ||
                    layout.scalarTypes?.some((item) => item.type === previousDefault));
                return untouched
                  ? {
                      ...row,
                      dataType: firstType,
                      registerCount: state.dataTypeResolver.unitCount(firstType) ?? 1,
                    }
                  : row;
              }),
            },
          ];
        }
        for (const row of sheet.rows) stopped.add(row.rowId);
        // 插件引用失效时保留原表，等待用户重新安装或手动处理。
        unavailable.add(sheet.sheetId);
        if (!sheet.rows.some((row) => row.pollingEnabled)) return [sheet];
        changed = true;
        return [
          {
            ...sheet,
            rows: sheet.rows.map((row) =>
              row.pollingEnabled ? { ...row, pollingEnabled: false } : row,
            ),
          },
        ];
      });
      for (const id of stopped) {
        if (state.traceWindows[id]) state.closeTraceWindow(id);
      }
      const visibilityChanged =
        unavailable.size !== state.unavailablePluginSheetIds.size ||
        [...unavailable].some((id) => !state.unavailablePluginSheetIds.has(id));
      if (changed || visibilityChanged)
        set({
          ...(visibilityChanged ? { unavailablePluginSheetIds: unavailable } : {}),
          ...(changed
            ? {
                workspace: {
                  ...state.workspace,
                  sheets,
                  activeSheetId: fixActiveSheetId(sheets, state.workspace.activeSheetId),
                },
              }
            : {}),
        });
    },
  } satisfies Partial<AppStoreState>;
}

export function createPreferencesSlice(set: StoreSetter) {
  return {
    setSettingsModalOpen: (settingsModalOpen) => set({ settingsModalOpen, helpModalOpen: false }),
    setHelpModalOpen: (helpModalOpen) =>
      set(helpModalOpen ? { settingsModalOpen: true, helpModalOpen } : { helpModalOpen }),
    setPendingDeleteSheetId: (pendingDeleteSheetId) => set({ pendingDeleteSheetId }),
    setPendingBulkClose: (pendingBulkClose) => set({ pendingBulkClose }),
    setTextSize: (textSize) =>
      set((state) => ({
        workspace: {
          ...state.workspace,
          preferences: { ...state.workspace.preferences, textSize },
        },
      })),
    setSystemTheme: (systemTheme) =>
      set((state) => ({
        systemTheme,
        theme: resolveTheme(state.workspace.preferences.theme, systemTheme),
      })),
    setTheme: (theme) =>
      set((state) => ({
        theme: resolveTheme(theme, state.systemTheme),
        workspace: {
          ...state.workspace,
          preferences: { ...state.workspace.preferences, theme },
        },
      })),
    setThemePrimary: (themePrimary) =>
      set((state) => ({
        themePrimary,
        workspace: {
          ...state.workspace,
          preferences: {
            ...state.workspace.preferences,
            themePrimary,
          },
        },
      })),
    setThemeColorSeed: (themeColorSeed) => set({ themeColorSeed }),
    setPluginsReady: (pluginsReady) => set({ pluginsReady }),
  } satisfies Partial<AppStoreState>;
}

export function createLayoutSlice(set: StoreSetter) {
  return {
    setSaveStatus: (saveStatus) => set({ saveStatus }),
    setWorkspaceRecovery: (workspaceRecovery) => set({ workspaceRecovery }),
    setActiveSheetId: (activeSheetId) =>
      set((state) => ({
        activeSheetId,
        workspace: { ...state.workspace, activeSheetId },
      })),

    setPanelLayout: (partial) =>
      set((state) => ({
        workspace: {
          ...state.workspace,
          panelLayout: { ...state.workspace.panelLayout, ...partial },
          updatedAt: Date.now(),
        },
      })),
  } satisfies Partial<AppStoreState>;
}
