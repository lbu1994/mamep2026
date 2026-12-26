/**
 * 工作区领域模型（docs/TECH_DESIGN.md §18）。
 * 只包含领域结构与受控工厂；运行时状态（连接、任务、Timer）不得进入该模型。
 */
import { defaultConfig } from "../connection/config";
import type { RegisterAddress, RegisterAddressLayout } from "../register/register-address";
import type { RawRegisterValue } from "../register/raw-value";
import type { Result } from "../result";
import type { TcpConnectionProfile } from "../connection/tcp-profile";

/** 品牌化 ID：避免不同类型 ID 互相混用（docs/AGENTS.md §9.2）。 */
export type WorkspaceId = string & { readonly __brand: "WorkspaceId" };
export type SheetId = string & { readonly __brand: "SheetId" };
export type RowId = string & { readonly __brand: "RowId" };
export type ConnectionProfileId = string & {
  readonly __brand: "ConnectionProfileId";
};
export type PluginId = string & { readonly __brand: "PluginId" };

/** Built-in types; floats have fixed widths and Unix timestamps use two or four words. */
import type {
  DeviceBinding,
  DeviceDefinitionMode,
  RowDefinition,
} from "../device-description/model";
export type BuiltinDataType =
  | "hex"
  | "unsigned"
  | "unsigned-0.1"
  | "unsigned-0.01"
  | "unsigned-0.001"
  | "unsigned-0.0001"
  | "signed"
  | "signed-0.1"
  | "signed-0.01"
  | "signed-0.001"
  | "signed-0.0001"
  | "binary"
  | "string"
  | "float32"
  | "float64"
  | "unix-timestamp"
  | "bool";

/**
 * Register data type IDs use strings in persisted workspaces.
 * Built-in types may span multiple words; plugin types use one register.
 */
export type DataType = BuiltinDataType | (string & {});

export const dataTypes: readonly BuiltinDataType[] = [
  "hex",
  "unsigned",
  "unsigned-0.1",
  "unsigned-0.01",
  "unsigned-0.001",
  "unsigned-0.0001",
  "signed",
  "signed-0.1",
  "signed-0.01",
  "signed-0.001",
  "signed-0.0001",
  "binary",
  "string",
  "float32",
  "float64",
  "unix-timestamp",
  "bool",
];

export function isBuiltinDataType(type: string): type is BuiltinDataType {
  return (dataTypes as readonly string[]).includes(type);
}

export type Parity = "none" | "even" | "odd";
export type FlowControl = "off" | "rts-cts" | "xon-xoff";
export type AddressAdjustMode = "off" | "on";
/** Register 地址列的显示/输入进制（按表独立设置，默认 DEC）。 */
export type RegisterRadix = "dec" | "hex";

/**
 * 表级地址变换配置（插件）：随工作区持久化，每表独立。
 * null=不调整；transformId 指向 addressTransform 贡献点注册的变换（默认内置）。
 */
export interface AddressTransformConfig {
  transformId: string;
  enabled: boolean;
  /** Immutable request copies contain only scalar JSON parameter values. */
  parameters?: Readonly<Record<string, string | number | boolean>> | undefined;
}

/**
 * 运行时地址变换（apply 为函数，不进入持久化/贡献点 payload；由插件 activate 注册）。
 * apply 失败（如 0 下溢）返回结构化错误，调用方保留用户输入。
 */
export interface AddressTransform {
  id: string;
  /** Host-assigned owner for communication logs. */
  pluginId?: string;
  protocol: string;
  titleKey?: string;
  defaultConfig?: {
    enabled: boolean;
    parameters?:
      Readonly<Record<string, string | number | boolean>> | undefined;
  };
  apply(
    userAddress: number,
    parameters?: Readonly<Record<string, string | number | boolean>>,
  ): Result<number>;
  validate?(
    userAddress: number,
    parameters?: Readonly<Record<string, string | number | boolean>>,
  ): Result<null>;
}

/** RTU 连接配置（docs/TECH_DESIGN.md §18.4 字段）。 */
export interface RtuConnectionProfile {
  id: ConnectionProfileId;
  name: string;
  protocol: "rtu";
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: Parity;
  flowControl: FlowControl;
  requestTimeoutMs: number;
  retryCount: number;
  /** 仅作提示，不用于自动连接（§19.3） */
  recentPortHint: string | null;
}

/** 范围行子行独立元数据：每寄存器独立 Name/Comment/Type+Scale。 */
export interface RegisterSubRowMeta {
  definition?: RowDefinition | undefined;
  name: string;
  comment: string;
  dataType: DataType;
}

/** Create empty per-word metadata; inherit the parent type except floats use HEX. */
export function createRegisterSubRowMeta(
  dataType: DataType,
): RegisterSubRowMeta {
  return { name: "", comment: "", dataType: singleRegisterDataType(dataType) };
}

/** Use HEX for individual words of floating-point and timestamp parent rows. */
export function singleRegisterDataType(dataType: DataType): DataType {
  return dataType === "float32" ||
    dataType === "float64" ||
    dataType === "unix-timestamp"
    ? "hex"
    : dataType;
}

/** Create per-word metadata; floating-point and timestamp parents use HEX children. */
export function createRegisterSubRowMetas(
  count: number,
  dataType: DataType,
): RegisterSubRowMeta[] {
  return Array.from({ length: count }, () =>
    createRegisterSubRowMeta(dataType),
  );
}

/**
 * 位级注释存储：
 * 外层 index = 寄存器序号（长度 = registerCount），内层长度固定 16、下标 = bit 号（0。15，显示时 bit15 在上）。
 * 某寄存器的 16 条注释全空时该元素为 `null`；整体全空时 `RegisterRow.bitComments` 为 `null`。
 */
export type RegisterBitComments = (string[] | null)[];

/**
 * 位级名称存储：结构同 `RegisterBitComments`（与注释对称）。
 * 位 Name 列可编辑（同 Comment 列），随工作区持久化并入撤销栈。
 */
export type RegisterBitNames = (string[] | null)[];

/** 寄存器行。addressDraft / addressValue / 校验状态分离（§17.2）。 */
export interface RegisterRow {
  definition?: RowDefinition | undefined;
  rowId: RowId;
  order: number;
  name: string;
  comment: string;
  /** 用户正在编辑的原始文本 */
  addressDraft: string;
  /** 已提交的合法地址；为空表示未配置 */
  addressValue: RegisterAddress | null;
  /** 覆盖的连续寄存器数：1=单寄存器；范围行 >1 */
  registerCount: number;
  dataType: DataType;
  /** WP polling selection for the current app session; restored as false. */
  pollingEnabled: boolean;
  /** Data 单元格单一当前值（§15.1） */
  cellText: string;
  /** 各寄存器原始值（单一事实源，替代 lastKnownRawValue）：null=未读；长度=registerCount */
  registerValues: RawRegisterValue[] | null;
  /** 范围行子行元数据：null=单寄存器行或老数据；范围行（registerCount>1）为长度=registerCount 的数组。 */
  registers: RegisterSubRowMeta[] | null;
  /** 位级注释：null=无位注释；长度=registerCount 的数组，每项为长度 16 的注释数组（下标=bit 号）或 null。 */
  bitComments: RegisterBitComments | null;
  /** 位级名称：结构同 bitComments；位 Name 列可编辑（同 Comment 列）。 */
  bitNames: RegisterBitNames | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * 表类型（插件）：核心 "holding-register" 或插件表类型 "<pluginId>:<tableTypeId>"。
 * 核心再增 3 个基础表（coil / discrete-input / input-register，RTU 承载）。
 */
export type SheetType =
  | "holding-register"
  | "coil"
  | "discrete-input"
  | "input-register"
  | (string & {});

/** 核心表类型 ID：holding-register + 三个基础表。 */
export type CoreSheetType =
  "holding-register" | "coil" | "discrete-input" | "input-register";

/** 基础表类型：coil / discrete-input / input-register（不含 holding-register）。 */
export type BasicSheetType = "coil" | "discrete-input" | "input-register";

export const CORE_SHEET_TYPE_IDS: readonly CoreSheetType[] = [
  "holding-register",
  "coil",
  "discrete-input",
  "input-register",
];

export const BASIC_SHEET_TYPE_IDS: readonly BasicSheetType[] = [
  "coil",
  "discrete-input",
  "input-register",
];

/**
 * 基础表 codec 协议 ID：
 * codec 请求不携带表类型（CodecReadRequest 仅 slaveAddress+addresses），
 * 故每个基础表类型注册独立 codec 实例，protocolId = `${BASIC_TABLES_PROTOCOL_PREFIX}:${tableType}`
 * （如 "modbus-basic-tables:coil"）。CommunicationSession codec 路径零改动。
 */
export const BASIC_TABLES_PROTOCOL_PREFIX = "modbus-basic-tables";

export function basicTablesProtocolId(tableType: BasicSheetType): string {
  return `${BASIC_TABLES_PROTOCOL_PREFIX}:${tableType}`;
}

/** 核心表类型元数据：只读语义由表类型决定（不加模型字段）。 */
export interface CoreTableTypeMeta {
  id: CoreSheetType;
  /** i18n 标题键（完整键，如 "table.tableType.coil"）。 */
  titleKey: string;
  readable: boolean;
  writable: boolean;
  /** 新建表默认 dataType。 */
  defaultDataType: DataType;
  /** 值语义为 0/1 位（bool）：coil/discrete-input 读/写为位值。 */
  bitValue: boolean;
  /** 设备定义消费方式；核心表均按完整值语义绑定。 */
  definitionMode: DeviceDefinitionMode;
}

/** 核心表类型元数据表（单一事实源）：UI 只读守卫、新建表、协议映射共用。 */
export const CORE_TABLE_TYPES: readonly CoreTableTypeMeta[] = [
  {
    id: "holding-register",
    titleKey: "table.tableType.holdingRegister",
    readable: true,
    writable: true,
    defaultDataType: "hex",
    bitValue: false,
    definitionMode: "value",
  },
  {
    id: "coil",
    titleKey: "table.tableType.coil",
    readable: true,
    writable: true,
    defaultDataType: "bool",
    bitValue: true,
    definitionMode: "value",
  },
  {
    id: "discrete-input",
    titleKey: "table.tableType.discreteInput",
    readable: true,
    writable: false,
    defaultDataType: "bool",
    bitValue: true,
    definitionMode: "value",
  },
  {
    id: "input-register",
    titleKey: "table.tableType.inputRegister",
    readable: true,
    writable: false,
    defaultDataType: "hex",
    bitValue: false,
    definitionMode: "value",
  },
];

/** Core bit tables accept only Bool; core register tables exclude Bool. */
export function isTableDataTypeSupported(
  sheetType: SheetType,
  dataType: DataType,
): boolean {
  const meta = coreTableTypeMeta(sheetType);
  if (meta === null) return true;
  return meta.bitValue ? dataType === "bool" : dataType !== "bool";
}

export function isCoreSheetType(type: string): type is CoreSheetType {
  return (CORE_SHEET_TYPE_IDS as readonly string[]).includes(type);
}

export function isBasicSheetType(type: string): type is BasicSheetType {
  return (BASIC_SHEET_TYPE_IDS as readonly string[]).includes(type);
}

export function coreTableTypeMeta(type: string): CoreTableTypeMeta | null {
  for (const meta of CORE_TABLE_TYPES) {
    if (meta.id === type) return meta;
  }
  return null;
}

/** 表类型是否可写（核心按元数据；插件表须经注册确认）。 */
export function sheetTypeWritable(
  type: string,
  pluginAvailable = false,
): boolean {
  const meta = coreTableTypeMeta(type);
  if (meta !== null) return meta.writable;
  return pluginAvailable;
}

export interface RegisterSheet {
  traceProfiles?: import("./trace-profile").TraceProfile[] | undefined;
  device?: DeviceBinding | undefined;
  addressLayout?: RegisterAddressLayout | undefined;
  sheetId: SheetId;
  name: string;
  /** 表类型：核心表类型或插件贡献的 <pluginId>:<tableTypeId>。 */
  type: SheetType;
  order: number;
  /** 打开/关闭状态：关闭的表仍在工作区中（侧边栏保留），仅从页签栏隐藏；默认打开。 */
  open: boolean;
  rows: RegisterRow[];
  /** Register 地址列进制：默认 DEC（每表独立） */
  registerRadix: RegisterRadix;
  /** Slave Address（从站地址）：每表独立设置，默认 1；请求使用当前表的值 */
  slaveAddress: number;
  /** 各列拖拽宽度（每表独立，随工作区持久化；只含用户拖拽过的列，未记录列用默认宽） */
  columnWidths: Record<string, number>;
  /** 各列拖拽后的排列顺序（每表独立，随工作区持久化；null=未拖拽过，使用默认顺序） */
  columnOrder: string[] | null;
  /** 写后回读配置（每表独立，随工作区持久化）：默认关闭（off）。 */
  writeVerify: ReadVerifySettings;
  /**
   * 表级地址变换配置（插件，每表独立，随工作区持久化）：
   * null=不调整；默认 null（迁移 v5→v6 把旧全局 profile.addressAdjust 复制到各表）。
   */
  addressTransform: AddressTransformConfig | null;
  createdAt: number;
  updatedAt: number;
}

export interface PollingSettings {
  /** 当前仅支持每行 WP 手动开关 */
  enabledBehavior: "manual";
  /** 内部值，不提供用户配置 */
  maxPendingPollingTasks: number;
}

export interface ReadVerifySettings {
  mode: "off" | "immediate" | "delayed";
  delayMs: number | null;
}

export interface PanelLayout {
  sidebarCollapsed: boolean;
  /** 侧边栏展开态宽度（px）；0 表示由桌面视口决定，拖宽后保存实际像素值。 */
  sidebarWidth: number;
  bottomPanelCollapsed: boolean;
  bottomPanelHeight: number;
  activeBottomTab: string;
}

/** 新工作区采用自适应侧栏。 */
export const DEFAULT_SIDEBAR_WIDTH = 0;

/** 桌面底部面板：边框 2、页签 38、消息列表留白 8、两行消息各 28px。 */
export const DEFAULT_BOTTOM_PANEL_HEIGHT = 104;

export type ResolvedTheme = "light" | "dark";
export type ThemePreference = "auto" | ResolvedTheme;

export function resolveTheme(preference: ThemePreference, system: ResolvedTheme): ResolvedTheme {
  return preference === "auto" ? system : preference;
}

/** Match the primary locale only. An explicit script takes precedence over the region. */
export function initialLanguage(locale: string | undefined): Preferences["language"] {
  if (!locale) return "en-US";
  try {
    const { language, script, region } = new Intl.Locale(locale.replaceAll("_", "-"));
    if (language === "zh" && (script === "Hans" ||
      (script === undefined && (region === "CN" || region === "SG")))) return "zh-CN";
  } catch {
    // Invalid locale tags use the same fallback as an unavailable preference.
  }
  return "en-US";
}

export interface Preferences {
  /** Omit to use the standard display size. */
  textSize?: "compact" | "standard" | "large" | undefined;
  theme: ThemePreference;
  language: "en-US" | "zh-CN";
  /**
   * 所选主题色预设（逆转任意取色；随工作区持久化）。
   * null=内置 Ant Design 默认蓝；插件注册色 = `<pluginId>:<colorId>`（完整预设 ID）。
   * 禁用/卸载插件后解析不到 → 回退默认；schema v7→v8 迁移旧任意 HEX → null。
   */
  themePrimary: string | null;
}

export interface PluginState {
  pluginId: PluginId;
  enabled: boolean;
  settings: Record<string, unknown>;
  lastKnownVersion: string | null;
  permissions: string[];
}

export interface MigrationRecord {
  fromVersion: number;
  toVersion: number;
  migratedAt: number;
}

export interface Workspace {
  schemaVersion: typeof workspaceSchemaVersion;
  workspaceId: WorkspaceId;
  name: string;
  createdAt: number;
  updatedAt: number;
  activeSheetId: SheetId | null;
  sheets: RegisterSheet[];
  /** Next default-name number per sheet type; absent in older workspaces. */
  sheetNameCounters?: Record<string, number>;
  connectionProfiles: (RtuConnectionProfile | TcpConnectionProfile)[];
  activeConnectionProfileId: ConnectionProfileId | null;
  pollingSettings: PollingSettings;
  panelLayout: PanelLayout;
  preferences: Preferences;
  notes: string;
  pluginStates: PluginState[];
  migrationHistory: MigrationRecord[];
}

/** 主程序正式发布 1.0.0 前，工作区格式固定为 v0。 */
export const workspaceSchemaVersion = 0;

/**
 * 工作区加载/恢复元数据：
 * 供 UI 在 `load()` 后经 `getRecoveryInfo()` 旁路读取，用于「恢复提示」；
 * 不改变 `load()` 的 `Result<Workspace>` 成功契约。
 * - `source:"none"`：主数据完好（正常恢复，不提示）；
 * - `source:"backup"`：主数据损坏，从备份恢复（提示来源=备份、恢复时间）；
 * - `source:"fresh"`: a default workspace; `pending` means the stored original is unchanged.
 */
export interface WorkspaceRecoveryInfo {
  /** Writes remain blocked until recovery or an explicit reset succeeds. */
  pending?: boolean | undefined;
  /** Durable archive reference; absent when archiving failed. */
  archiveId?: string | undefined;
  /** Validated backup summary. The backup is not applied before confirmation. */
  preview?:
    | {
        name: string;
        sheets: number;
        rows: number;
        connections: number;
        schemaVersion: number;
      }
    | undefined;
  /** 是否发生了恢复（备份恢复 / 重建为空工作区）。 */
  recovered: boolean;
  /** 恢复来源。 */
  source: "none" | "backup" | "fresh";
  /** 发生恢复的时间戳（ms）。 */
  recoveredAt: number;
  /** 若从备份恢复，备份的写入时间戳（可空，IndexedDB 无法可靠记录时置 null）。 */
  backupTimestamp: number | null;
  /** 恢复失败时的错误码/类别（`source:"fresh"` 时携带）。 */
  errorCode: string | null;
}

let idCounter = 0;

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

export function newWorkspaceId(): WorkspaceId {
  return nextId("ws") as WorkspaceId;
}

export function newSheetId(): SheetId {
  return nextId("sheet") as SheetId;
}

export function newRowId(): RowId {
  return nextId("row") as RowId;
}

export function newConnectionProfileId(): ConnectionProfileId {
  return nextId("conn") as ConnectionProfileId;
}

/** 创建默认 RTU 连接配置（值来自集中 defaultConfig）。 */
export function createDefaultRtuProfile(name = "RTU"): RtuConnectionProfile {
  const c = defaultConfig.rtu;
  return {
    id: newConnectionProfileId(),
    name,
    protocol: "rtu",
    baudRate: c.baudRate,
    dataBits: c.dataBits,
    stopBits: c.stopBits,
    parity: c.parity,
    flowControl: c.flowControl,
    requestTimeoutMs: c.requestTimeoutMs,
    retryCount: c.retryCount,
    recentPortHint: null,
  };
}

/** 创建默认 TCP 连接配置（值来自集中 defaultConfig）。 */
export function createDefaultTcpProfile(name = "TCP"): TcpConnectionProfile {
  const c = defaultConfig.tcp;
  return {
    id: newConnectionProfileId(),
    name,
    protocol: "tcp",
    // 默认 host 置空（Header Connect 直连）：删除默认占位 "127.0.0.1"，
    // 使「TCP 已填入 IP」以 host 非空为准——首次需用户在连接设置里显式填写。
    host: "",
    port: 502,
    unitId: c.unitId,
    connectTimeoutMs: c.connectTimeoutMs,
    requestTimeoutMs: c.requestTimeoutMs,
    retryCount: c.retryCount,
    autoReconnect: c.autoReconnect,
  };
}

/**
 * 创建新的空寄存器行。
 * `unitCountOf` 给出插件标量类型占用的单元数（由调用方的数据类型解析器提供），缺省为 1。
 */
export function createEmptyRow(
  sheetType: SheetType = "holding-register",
  layout?: RegisterAddressLayout,
  unitCountOf: (type: string) => number = () => 1,
): RegisterRow {
  const now = Date.now();
  const firstScalar = layout?.scalarTypes?.[0]?.type;
  return {
    rowId: newRowId(),
    order: 0,
    name: "",
    comment: "",
    addressDraft: "",
    addressValue: null,
    registerCount: firstScalar === undefined ? 1 : unitCountOf(firstScalar),
    dataType: layout?.scalarTypes?.[0]?.type ?? layout?.defaultDataType ?? coreTableTypeMeta(sheetType)?.defaultDataType ?? "hex",
    pollingEnabled: false,
    cellText: "",
    registerValues: null,
    registers: null,
    bitComments: null,
    bitNames: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** 创建新的寄存器表标签页。 */
/** 新建表默认空行：order 从 1 连续编号（与 renumberRows 惯例一致）。 */
function createDefaultSheetRows(count: number): RegisterRow[] {
  return Array.from({ length: count }, (_, index) => {
    const row = createEmptyRow();
    row.order = index + 1;
    return row;
  });
}

export function createRegisterSheet(
  name: string,
  order: number,
  type: SheetType = "holding-register",
): RegisterSheet {
  const now = Date.now();
  const meta = coreTableTypeMeta(type);
  const defaultDataType = meta?.defaultDataType ?? "hex";
  const rows = createDefaultSheetRows(
    defaultConfig.registerTable.defaultRowCount,
  );
  // 基础表：按表类型默认 dataType（coil → bool）。
  for (const row of rows) {
    row.dataType = defaultDataType;
  }
  return {
    sheetId: newSheetId(),
    name,
    type,
    order,
    open: true,
    rows,
    registerRadix: defaultConfig.registerTable.addressRadix,
    slaveAddress: defaultConfig.registerTable.slaveAddress,
    columnWidths: {},
    columnOrder: null,
    // 写后回读默认 OFF（写入成功即结束，不回读）。
    writeVerify: { mode: "off", delayMs: null },
    // 表级地址变换默认关闭：不调整。
    addressTransform: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Create an offline workspace with one sheet and a default RTU profile.
 * UI callers may supply the initial name from their English table-type resource.
 * Host callers use the same default name without importing UI resources.
 */
export function createEmptyWorkspace(
  initialSheetName = "HOLDING REGISTERS 1",
  language: Preferences["language"] = "en-US",
): Workspace {
  const now = Date.now();
  const profile = createDefaultRtuProfile();
  const sheet = createRegisterSheet(initialSheetName, 0);
  return {
    schemaVersion: workspaceSchemaVersion,
    workspaceId: newWorkspaceId(),
    name: "Workspace",
    createdAt: now,
    updatedAt: now,
    activeSheetId: sheet.sheetId,
    sheets: [sheet],
    sheetNameCounters: { "holding-register": 2 },
    connectionProfiles: [profile],
    activeConnectionProfileId: profile.id,
    pollingSettings: {
      enabledBehavior: "manual",
      maxPendingPollingTasks: defaultConfig.polling.maxPendingPollingTasks,
    },
    panelLayout: {
      sidebarCollapsed: false,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      bottomPanelCollapsed: false,
      bottomPanelHeight: DEFAULT_BOTTOM_PANEL_HEIGHT,
      activeBottomTab: "messages",
    },
    preferences: { theme: "auto", language, themePrimary: null },
    notes: "",
    pluginStates: [],
    migrationHistory: [],
  };
}
