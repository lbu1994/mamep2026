import type { TraceBuffer } from "@mamep2026/application/trace-buffer";
import type { TraceIdentity, TraceSample } from "@mamep2026/communication";
import type {
  AddressTransformConfig,
  DataType,
  PanelLayout,
  ReadVerifySettings,
  RegisterRadix,
  RegisterRow,
  RequestRoute,
  RowId,
  SheetId,
  SheetType,
  ResolvedTheme,
  ThemePreference,
  Workspace,
  WorkspaceRecoveryInfo,
} from "@mamep2026/domain";
import type { ConnectionState } from "@mamep2026/communication";
import type { SerialDeviceHandle } from "@mamep2026/platform-api";
import type { CommunicationLogEntry, ApplicationMessage } from "@mamep2026/logging";
import type { SaveStatus } from "@mamep2026/workspace";
import type { RegisterAddressLayout, Result } from "@mamep2026/domain";
import type { DataTypeResolver } from "@mamep2026/data-conversion";
import type { AddressAliasHandlers } from "@mamep2026/plugin-api/host";
import { type ChildMetaPatch, type RowClipboardData } from "@mamep2026/register-table";
import { type UndoEntry } from "@mamep2026/register-table";
import type { ThemeConfig } from "antd";
import {
  type ApplyManualResultOptions,
  type RowFailure,
  type RowSuccess,
  type RowSuccessKind,
} from "../features/register-table/rows/row-result";
import type { AppHost } from "../host/host";
import type { PersistedConnectionSettings } from "../features/connection/connection-settings-model";
import type { StoreApi } from "zustand";
import type {
  TraceAverageStats,
  WorkspaceImportDraft,
  WorkspaceImportApplyOptions,
  WorkspaceImportParser,
} from "./app-store";

export type BufferSizeOption = "continue" | "100" | "500" | "1000" | "1500" | "2000" | "3000";

export interface TraceWindowSample extends TraceSample {
  scalar?: boolean;
  no: number;
  value: string;
  dataType: DataType;
}

export interface TraceWindowModel {
  rowId: RowId;
  bufferSize: BufferSizeOption;
  /** Speed 滑块 0..100（Quick -> Slow）。 */
  speed: number;
  playing: boolean;
  started: boolean;
  buffer: TraceBuffer<TraceWindowSample>;
  generation: number;
  restartVersion: number;
  nextNo: number;
  binding:
    | (TraceIdentity & {
        route: Readonly<RequestRoute>;
        address: number;
        quantity: number;
        dataType: DataType;
      })
    | null;
  average: string | null;
  averageStats: TraceAverageStats | null;
}

/** 工作区导入预览摘要（PRD §8.3 P1）：确认导入前展示给用户。 */
export interface WorkspaceImportPreview {
  name: string;
  sheets: number;
  rows: number;
  connections: number;
  schemaVersion: number;
}

/**
 * Host 装配状态（启动骨架）：宿主实现按运行时平台动态加载（composition root
 * 在渲染前置 `"assembling"`），MamepApp 据此显示启动占位；装配失败以 `"failed"` 保持
 * 「无 Host 可操作」（能力入口依 host 为空自然禁用），不阻断应用。
 */
export type HostStatus = "assembling" | "ready" | "failed";

export interface AppStoreState {
  host: AppHost | null;
  workspace: Workspace;
  loaded: boolean;
  /**
   * Host 装配状态：**默认 `"ready"`**（非应用运行时——单测/组件隔离渲染不经动态装配）；
   * 真实启动由 `apps/web/src/main.tsx` 在渲染前置 `"assembling"`，由装配编排改写终态。
   */
  hostStatus: HostStatus;
  connectionState: ConnectionState;
  activeSheetId: SheetId | null;
  connectionModalOpen: boolean;
  /** 会话内已选串口（Header Connect 直连）：仅会话内存，不持久化（§19.3）。 */
  selectedSerialHandle: SerialDeviceHandle | null;
  /** 会话内已选串口端口 ID（enumerated 下拉框 value）；与 selectedSerialHandle 成对。 */
  selectedSerialPortId: string | null;
  /** 连接设置/直连的错误展示（决策 5）：Header 直连失败回退弹窗时经此显示；会话内，不持久化。 */
  connectError: string | null;
  settingsModalOpen: boolean;
  /** 帮助/关于弹窗（键盘操作：Ctrl+/ 或 ? 打开，入 store 供快捷键弹窗抑制）。 */
  helpModalOpen: boolean;
  pendingDeleteSheetId: SheetId | null;
  /** 批量关闭（其他、左侧或右侧）确认弹窗状态；null 表示未在确认。 */
  pendingBulkClose: { kind: "others" | "right" | "left"; sheetId: SheetId } | null;
  theme: ResolvedTheme;
  systemTheme: ResolvedTheme;
  /** 所选主题色预设：null=内置 Ant Design 默认蓝；插件色=`<pluginId>:<colorId>`；随工作区持久化。 */
  themePrimary: string | null;
  /**
   * 首帧主色种子：所选插件主题色**上次解析出**的
   * `colorPrimary`（启动缓存恢复写入，插件就绪后由 `MamepApp` 回写）。仅用于「插件贡献尚未就绪」的
   * 过渡着色 —— 主题色的唯一事实源仍是工作区 `preferences.themePrimary`。
   */
  themeColorSeed: string | null;
  /**
   * 插件注册表就绪（`host.startPlugins()` 落定）：就绪后主色以注册表为准
   * （解析不到 = 插件已禁用/卸载 → 回退默认蓝）；装配编排经 sinks 置位。
   */
  pluginsReady: boolean;
  /**
   * 宿主提供的完整 antd 主题（VSCode 完整令牌映射，ui-theme buildVscodeTheme 产出）；
   * null=回退 buildTheme 两态。运行时派生（随宿主主题事件更新），不持久化。
   */
  themeConfig: ThemeConfig | null;
  /** 数据类型解析器：内置 + 插件类型；App.tsx 装配后注入。 */
  dataTypeResolver: DataTypeResolver;
  /**
   * 地址别名解析器：插件表类型的“参数”等地址表示经此读取当前激活的运行时。
   * 未注入/未注册返回 null（表格不渲染别名列）。
   */
  addressAliasResolver: (aliasId: string) => AddressAliasHandlers | null;
  saveStatus: SaveStatus;
  /** 工作区加载恢复元数据（恢复提示）：加载后由 App.tsx 写入；null=无恢复。 */
  workspaceRecovery: WorkspaceRecoveryInfo | null;
  /** 撤销/重做历史栈（TECH_DESIGN §24.4；纯内存会话状态，不随工作区持久化）。 */
  undoStack: UndoEntry[];
  redoStack: UndoEntry[];
  messages: ApplicationMessage[];
  unreadPanelError: ApplicationMessage | null;
  commLogAutoScroll: boolean;
  commLog: CommunicationLogEntry[];
  traceWindows: Record<string, TraceWindowModel>;
  /** Back-to-front window order, independent of row ID spelling. */
  traceWindowOrder: RowId[];
  /** Each new request focuses the target after its menu has closed. */
  traceFocusRequest: { rowId: RowId } | null;
  pollingKeys: Record<string, string>;
  /** 当前会话中每行最近一次轮询结果；不持久化，加载工作区或重新开启 WP 时清除。 */
  pollingOutcomes: Record<RowId, "success" | "failure" | undefined>;
  /** Successful read delivery time and identity; session-only, including unchanged values. */
  rowReadCompletions: Record<RowId, { receivedAt: number } | undefined>;
  /** 行操作结果三态状态点（纯 UI 会话状态，不持久化，§19.2 同 selectedRowIds）。 */
  rowResults: Record<RowId, RowFailure | undefined>;
  rowDirty: Record<RowId, boolean>;
  rowSuccess: Record<RowId, RowSuccess | undefined>;
  /** Data/地址列编辑校验错误（纯 UI 会话状态，不持久化；键=`${rowId}:data|address`）。 */
  cellValidationErrors: Record<string, RowFailure | undefined>;
  /** 工作区导入草稿（解析通过待确认；null=无待确认导入）。纯 UI 会话状态，不持久化。 */
  workspaceImportDraft: WorkspaceImportDraft | null;
  workspaceImportParser: WorkspaceImportParser | null;

  setHost: (host: AppHost) => void;
  /** 设置 Host 装配状态（启动骨架；由装配编排调用）。 */
  setHostStatus: (status: HostStatus) => void;
  /** 注入数据类型解析器：App.tsx 装配插件 dataType 运行时后调用。 */
  setDataTypeResolver: (resolver: DataTypeResolver) => void;
  /** 注入地址别名解析器：装配插件 addressAlias 注册面后调用。 */
  setAddressAliasResolver: (resolver: (aliasId: string) => AddressAliasHandlers | null) => void;
  setWorkspace: (workspace: Workspace) => void;
  /** 设置工作区导入草稿（解析通过待确认）；null 清除/关闭预览。 */
  setWorkspaceImportDraft: (draft: WorkspaceImportDraft | null) => void;
  /** 注入原始 JSON 文本解析器（生产组合根提供 Worker 实现）。 */
  setWorkspaceImportParser: (parser: WorkspaceImportParser | null) => void;
  /**
   * 应用当前导入草稿替换工作区（清空撤销栈、触发自动保存）；无草稿时 no-op。
   * expectedDraft 用于取消后阻止已排队提交作用于新草稿。
   */
  applyWorkspaceImport: (
    expectedDraft?: WorkspaceImportDraft,
    options?: WorkspaceImportApplyOptions,
  ) => void;
  /** Complete startup with all core sheet types in the same state update. */
  unavailablePluginSheetIds: ReadonlySet<SheetId>;
  reconcilePluginSheets: () => void;
  setLoaded: () => void;
  setConnectionState: (state: ConnectionState) => void;
  setConnectionModalOpen: (open: boolean) => void;
  setSerialSelection: (handle: SerialDeviceHandle | null, portId: string | null) => void;
  setConnectError: (error: string | null) => void;
  setSettingsModalOpen: (open: boolean) => void;
  setHelpModalOpen: (open: boolean) => void;
  setPendingDeleteSheetId: (sheetId: SheetId | null) => void;
  setPendingBulkClose: (
    pendingBulkClose: { kind: "others" | "right" | "left"; sheetId: SheetId } | null,
  ) => void;
  setTextSize: (size: NonNullable<Workspace["preferences"]["textSize"]>) => void;
  setTheme: (theme: ThemePreference) => void;
  setSystemTheme: (theme: ResolvedTheme) => void;
  /**
   * 所选主题色预设：null=内置默认蓝；插件色 = `<pluginId>:<colorId>`（完整预设 ID）。
   * 持久化到 workspace.preferences.themePrimary（随自动保存）。
   */
  setThemePrimary: (primary: string | null) => void;
  /** 回写「上次解析出的主色种子」（仅插件就绪后调用；用于首帧过渡与启动缓存）。 */
  setThemeColorSeed: (seed: string | null) => void;
  /** 置插件注册表就绪（装配编排在 `host.startPlugins()` 落定后调用，fail-open）。 */
  setPluginsReady: (ready: boolean) => void;
  /** 撤销上一步工作区编辑（TECH_DESIGN §24.4）；无可撤销项时 no-op。 */
  undo: () => void;
  /** 重做被撤销的编辑；无重做项时 no-op。 */
  redo: () => void;
  /** 设置宿主完整主题（VSCode ui-theme；null=回退 buildTheme 两态）。运行时派生，不持久化。 */
  setThemeConfig: (themeConfig: ThemeConfig | null) => void;
  /** 记录界面语言选择到工作区偏好（随自动保存持久化；i18n 引擎切换由组件层调用）。 */
  setLanguage: (language: "en-US" | "zh-CN") => void;
  /** 更新活动连接配置的持久化设置（除串口/端口选择外的全部参数），随自动保存持久化。 */
  setConnectionSettings: (settings: PersistedConnectionSettings) => void;
  setSaveStatus: (status: SaveStatus) => void;
  /** 设置工作区加载恢复元数据（恢复提示）；null 清除。 */
  setWorkspaceRecovery: (recovery: WorkspaceRecoveryInfo | null) => void;
  setActiveSheetId: (sheetId: SheetId) => void;
  /** 更新工作区面板布局（侧栏/底部面板折叠、高度、活动 tab），随自动保存持久化。 */
  setPanelLayout: (partial: Partial<PanelLayout>) => void;

  updateRow: (rowId: RowId, updater: (row: RegisterRow) => RegisterRow) => void;
  /** 修改行 Name（可撤销，§24.4）；Data 等运行时字段不走此路径。 */
  setRowName: (rowId: RowId, name: string) => void;
  /** 修改行 Comment（可撤销，§24.4）。 */
  setRowComment: (rowId: RowId, comment: string) => void;
  /** 修改行 WP 轮询开关（可撤销，§24.4「修改轮询设置」）。 */
  setPollingEnabled: (rowId: RowId, enabled: boolean) => void;
  commitRowAddress: (rowId: RowId, draft: string) => Result<RegisterRow>;
  /** 提交地址别名（如参数号）：解析为数字后按当前表进制写入地址列。 */
  commitRowAddressAlias: (rowId: RowId, aliasId: string, text: string) => Result<RegisterRow>;
  /** 提交 Data 单元格文本：按 Type 校验；失败保留输入并记录校验错误（§17/§23）。 */
  commitCellText: (rowId: RowId, text: string) => Result<RegisterRow>;
  /** 提交范围行子行 Data：按子行自身 Type 校验/解析，回写父行 registerValues[i] 并重算父行组合文本。 */
  commitChildCellText: (parentRowId: RowId, index: number, text: string) => Result<RegisterRow>;
  /** 更新范围行子行独立元数据（name/comment/dataType），随父行持久化。 */
  setChildMeta: (parentRowId: RowId, index: number, patch: ChildMetaPatch) => void;
  /**
   * 位明细：设置某寄存器的一位（0/1）。
   * 只改当前值（registerValues + 父行 cellText），**不写设备、不入撤销栈**（与 Data 编辑一致）。
   * `registerRowId`：该寄存器所在行（单寄存器行=自身；范围行=父行），`registerIndex` 为寄存器序号。
   */
  setRegisterBitValue: (
    registerRowId: RowId,
    registerIndex: number,
    bit: number,
    value: 0 | 1,
  ) => void;
  /**
   * 位明细：写入某寄存器的位注释（空串=清除）。
   * 属编辑字段（同 Name/Comment），随工作区持久化并**入撤销栈**。
   */
  setBitComment: (parentRowId: RowId, registerIndex: number, bit: number, comment: string) => void;
  /**
   * 位明细：写入某寄存器的位名称（空串=清除）。
   * 与 `setBitComment` 完全对称（编辑字段、入撤销栈）。
   */
  setBitName: (parentRowId: RowId, registerIndex: number, bit: number, name: string) => void;
  addRow: (sheetId: SheetId) => void;
  deleteRow: (sheetId: SheetId, rowId: RowId) => void;
  sortRowsByAddress: (sheetId: SheetId, descending: boolean) => void;
  moveRow: (sheetId: SheetId, rowId: RowId, direction: "up" | "down") => void;
  /** dnd-kit 拖拽排序：把行移动到目标索引（arrayMove 语义，越界钳制）。 */
  moveRowToIndex: (sheetId: SheetId, rowId: RowId, targetIndex: number) => void;
  duplicateRowInSheet: (sheetId: SheetId, rowId: RowId) => void;
  /** 行多选与剪贴板：会话状态，不随工作区持久化（§19.2）。 */
  selectedRowIds: RowId[];
  /** Latest copied row block; used while the system write is pending or failed. */
  clipboardPayload: RowClipboardData[] | null;
  /** System write status for clipboardPayload; null means no application copy. */
  clipboardWriteStatus: "pending" | "succeeded" | "failed" | null;
  /** 剪贴板来源表类型：跨类型粘贴被拒；null=无来源（外部 CSV）不限制。 */
  clipboardSourceSheetType: SheetType | null;
  setSelectedRowIds: (rowIds: RowId[]) => void;
  insertRowAfter: (sheetId: SheetId, rowId: RowId) => void;
  insertRowBefore: (sheetId: SheetId, rowId: RowId) => void;
  moveSelectedRows: (sheetId: SheetId, direction: "up" | "down") => void;
  deleteSelectedRows: (sheetId: SheetId) => void;
  copySelectedRows: (sheetId: SheetId) => void;
  cutSelectedRows: (sheetId: SheetId) => void;
  /** 粘贴到 beforeRowId 上方；beforeRowId 为 null 时追加到表尾。 */
  applyRegisterCsvImport: ReturnType<typeof import("./slices/register-csv").createRegisterCsvSlice>["applyRegisterCsvImport"];
  pasteRows: (sheetId: SheetId, beforeRowId: RowId | null) => Promise<void>;
  /** Create a typed sheet; plugin callers may supply their English group title. */
  addSheet: (
    type?: SheetType,
    englishTitle?: string,
    addressLayout?: RegisterAddressLayout,
  ) => void;
  renameSheet: (sheetId: SheetId, name: string) => void;
  /** 关闭一张表（非破坏性）：表仍保留在工作区（侧边栏可见），仅从页签栏隐藏。 */
  closeSheet: (sheetId: SheetId) => void;
  /** 打开一张已关闭的表并设为活动表（侧边栏点击）。 */
  openSheet: (sheetId: SheetId) => void;
  /** 真正删除一张表（破坏性）：从工作区移除；删除唯一表后重建默认空表。 */
  deleteSheet: (sheetId: SheetId) => void;
  /** 关闭除目标表外的所有表（非破坏性）；目标表保留并成为活动表。 */
  closeOtherSheets: (sheetId: SheetId) => void;
  /** 关闭目标表左侧已打开的可见页签，并激活目标表。 */
  closeSheetsToLeft: (sheetId: SheetId, visibleSheetIds: readonly SheetId[]) => void;
  /** 关闭目标表右侧的所有表，目标表保留并成为活动表。 */
  closeSheetsToRight: (sheetId: SheetId) => void;
  duplicateSheet: (sheetId: SheetId) => void;
  moveSheetTo: (sheetId: SheetId, toIndex: number) => void;
  setRowDataType: (rowId: RowId, dataType: DataType) => void;
  /** 设置某张表的 Register 地址列进制（DEC/HEX），随自动保存持久化。 */
  setSheetRegisterRadix: (sheetId: SheetId, radix: RegisterRadix) => void;
  /** 设置某张表的 Slave Address（每表独立，随表持久化，IndexedDB 自动保存）。 */
  setSheetSlaveAddress: (sheetId: SheetId, slave: number) => void;
  /** 设置某张表的写后回读配置（每表独立，随表持久化）。 */
  setSheetWriteVerify: (sheetId: SheetId, settings: ReadVerifySettings) => void;
  /** 设置某张表的表级地址变换配置（每表独立，随表持久化；可撤销）。 */
  setSheetAddressTransform: (sheetId: SheetId, config: AddressTransformConfig | null) => void;
  /** 设置某张表的列宽（每表独立，随表持久化，IndexedDB 自动保存）。 */
  setSheetColumnWidths: (sheetId: SheetId, widths: Record<string, number>) => void;
  /** 设置某张表的列排列顺序（每表独立，随表持久化；null=恢复默认顺序）。 */
  setSheetColumnOrder: (sheetId: SheetId, order: string[] | null) => void;

  openTraceWindow: (rowId: RowId) => void;
  closeTraceWindow: (rowId: RowId) => void;
  bindTrace: (rowId: RowId) => TraceWindowModel["binding"];
  invalidateTrace: (rowId: RowId) => void;
  clearTrace: (rowId: RowId) => void;
  setTracePlaying: (rowId: RowId, playing: boolean) => void;
  setTraceBufferSize: (rowId: RowId, bufferSize: BufferSizeOption) => void;
  setTraceSpeed: (rowId: RowId, speed: number) => void;
  appendTraceSample: (rowId: RowId, sample: TraceWindowSample) => void;
  setTraceAverage: (rowId: RowId, average: string | null, stats?: TraceAverageStats | null) => void;

  appendMessage: (message: ApplicationMessage) => void;
  appendCommLog: (entry: CommunicationLogEntry) => void;
  clearMessages: () => void;
  markPanelErrorsRead: () => void;
  setCommLogAutoScroll: (enabled: boolean) => void;
  clearCommLog: () => void;
  setNotes: (notes: string) => void;

  /** 手动读/写结果：更新失败态与成功点（成功点仅手动操作触发，§row-result）。 */
  recordManualResult: (
    rowId: RowId,
    result: Result<unknown>,
    kind: RowSuccessKind,
    options?: ApplyManualResultOptions,
  ) => void;
  /** 轮询/全表读取逐行结果：成功清失败/编辑完成态；失败幂等写失败态（不产生成功点）。 */
  recordPollResult: (rowId: RowId, result: Result<unknown>) => void;
  /** Data 编辑提交：对比编辑前后值设置/清除编辑完成态；编辑覆盖成功态。 */
  recordRowEdit: (rowId: RowId, before: string, after: string) => void;
}

export type StoreSetter = StoreApi<AppStoreState>["setState"];
export type StoreReader = StoreApi<AppStoreState>["getState"];
