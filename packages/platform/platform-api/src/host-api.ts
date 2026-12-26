import type { AddressTransformConfig } from "@mamep2026/domain";
import { type DeviceTransferRequest, type DeviceTransferReply } from "@mamep2026/plugin-api/host";
import { type HostPluginSnapshot, type StoredSheetCheckRequest } from "@mamep2026/plugin-api/host";
import type { PlatformCapabilities, Result } from "@mamep2026/domain";
import type { TraceIdentity } from "@mamep2026/communication";
import {
  type BatchReadRowPayload,
  type PluginContributionQueryResponse,
  type PluginRpcPayload,
  type PluginRuntimeLoadPayload,
  type PluginRuntimeUnloadPayload,
  type PluginStoreCleanupResponse,
  type PluginStoreDataPayload,
  type PluginStoreDataResponse,
  type PluginStoreInspectResponse,
  type RequestRoutePayload,
  type ReadVerifySettingsPayload,
  type RegisterRowPayload,
  type SessionTcpConnectPayload,
  type WriteOutcomePayload,
} from "./session-payloads";
import type {
  SerialPortOption,
  ColorThemeKind,
  SessionConnectPayload,
  SessionStateResponse,
  SessionBatchReadResponse,
  SaveTextFileResponse,
  OpenTextFileOptions,
  OpenTextFileResponse,
  WorkspaceLoadResponse,
} from "./host-payloads";
import type { MamepHostEvent, HostDebugState } from "./host-message";

/** preload 暴露给渲染进程的白名单桥（docs/TECH_DESIGN.md §22.1：不暴露通用 ipcRenderer）。 */
export interface MamepHostApi {
  traceDisk?: import("./trace-disk").TracePort;
  /** 渲染进程据此识别运行于 Electron。 */
  readonly platform: "electron";
  /** Initial UI language, available before the first workspace request. */
  readonly bootstrap?: { readonly version: 0; readonly language: "zh-CN" | "en-US" };
  getCapabilities(): Promise<Result<PlatformCapabilities>>;
  getAppVersion(): Promise<Result<string>>;
  copyTextToClipboard(text: string): Promise<Result<void>>;
  /** 系统剪贴板无文本时返回 ok(null)。 */
  readTextFromClipboard(): Promise<Result<string | null>>;
  /**
   * 回传串口选择结果给主进程（Electron enumerated）：portId 空串 = 用户取消
   * （对应主进程 select-serial-port callback("")）。成功返回 ok(null)。
   */
  selectSerialPort(portId: string): Promise<Result<null>>;
  /** 订阅主进程事件；返回取消订阅函数。 */
  onEvent(listener: (event: MamepHostEvent) => void): () => void;
  /** 开发/测试探针：主进程内部状态（生产构建返回 fail）。 */
  getDebugState(): Promise<Result<HostDebugState | null>>;
  /** 打开并连接主进程 TCP 会话（session-tcp-connect；Electron TCP 走主进程）。 */
  sessionTcpConnect(payload: SessionTcpConnectPayload): Promise<Result<null>>;

  /**
   * 保存文本文件（save-text-file 通信日志 CSV 导出）：
   * 浏览器触发 Blob 下载；桌面端弹保存对话框落盘（用户取消返回 ok({ saved: false })）。
   */
  deviceTransfer?(request: DeviceTransferRequest): Promise<Result<DeviceTransferReply>>;
  saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>>;
  /**
   * 打开文件对话框并读取 UTF-8 文本（open-text-file 工作区导入）：
   * 桌面端弹系统打开对话框；用户取消返回 ok({ content: null })（非错误）。
   */
  openTextFile(options?: OpenTextFileOptions): Promise<Result<OpenTextFileResponse>>;

  /**
   * 加载主进程文件仓储工作区（workspace-load）：返回
   * serializeWorkspace 序列化 JSON 字符串（无文件 = 空工作区序列化结果）。
   */
  workspaceLoad(): Promise<Result<WorkspaceLoadResponse>>;
  /**
   * 保存工作区到主进程文件仓储（workspace-save）：
   * content 为 serializeWorkspace 序列化 JSON 字符串，主进程校验后原子落盘。
   */
  workspaceSave(content: string): Promise<Result<null>>;
  /** 清除主进程文件仓储（workspace-clear）：删除主文件与备份。 */
  workspaceClear(): Promise<Result<null>>;
  /**
   * 创建主进程文件仓储备份（workspace-create-backup）：
   * 当前工作区文件轮转为 .bak（§19.1 createBackup）。
   */
  workspaceCreateBackup(): Promise<Result<null>>;
  /** Restore a confirmed backup or export the preserved source. No paths are accepted. */
  workspaceRecovery?(action: "restore" | "export"): Promise<Result<WorkspaceLoadResponse>>;

  /**
   * 加载插件存储（plugin-store-load）：返回已安装插件清单 + 启用状态。
   * 无数据时返回空数组（非错误）。
   */
  pluginStoreLoad(): Promise<Result<PluginStoreDataResponse>>;
  /**
   * 保存插件存储（plugin-store-save）：data 为插件存储载荷。
   * 主进程/扩展宿主持久化后返回。
   */
  pluginStoreSave(data: PluginStoreDataPayload): Promise<Result<null>>;
  /**
   * 诊断持久化中无法解析的已安装插件记录（plugin-store-recovery / inspect）。
   * 宿主未实现恢复能力时返回能力错误。
   */
  pluginStoreInspect(): Promise<Result<PluginStoreInspectResponse>>;
  /**
   * 删除无法解析的已安装插件记录并保留其余记录（plugin-store-recovery / cleanup）。
   * 宿主未实现恢复能力时返回能力错误。
   */
  pluginStoreCleanup(): Promise<Result<PluginStoreCleanupResponse>>;
  /** Optional for older bridges; missing support must not advertise host contributions. */
  hostPluginState?(check?: StoredSheetCheckRequest): Promise<Result<HostPluginSnapshot>>;
  reloadHostPlugin?(pluginId: string): Promise<Result<HostPluginSnapshot>>;

  /**
   * 插件运行时桥：
   * - plugin-runtime-load / plugin-runtime-unload：请求宿主加载/卸载 Host 插件实例；
   * - plugin-rpc：渲染 ↔ 宿主通用插件调用桥（method/args 由插件自定）；
   * - plugin-contribution-query：查询宿主侧已装配贡献点。
   * 宿主侧均在本桥返回 PLUGIN_RUNTIME_NOT_AVAILABLE 能力错误，不执行第三方代码。
   */
  pluginRuntimeLoad(payload: PluginRuntimeLoadPayload): Promise<Result<null>>;
  pluginRuntimeUnload(payload: PluginRuntimeUnloadPayload): Promise<Result<null>>;
  pluginRpc(payload: PluginRpcPayload): Promise<Result<unknown>>;
  pluginContributionQuery(payload?: {
    pointId?: string;
  }): Promise<Result<PluginContributionQueryResponse>>;

  // ---- 远程会话 RPC（两端 TCP 接线：Electron TCP 会话在主进程，Renderer 远程代理）----

  sessionDisconnect(): Promise<Result<null>>;
  /** 查询会话状态快照（session-get-state）。 */
  sessionGetState(): Promise<Result<SessionStateResponse>>;
  /** TCP Unit ID 会话内动态修改（session-set-unit-id）：对后续请求生效。 */
  sessionSetUnitId(unitId: number): Promise<Result<null>>;
  /** 表级 Address Adjust（session-set-address-transform）：host 端会话同步活动表地址变换配置。 */
  sessionSetAddressTransform(config: AddressTransformConfig | null): Promise<Result<null>>;
  /** 单行读（session-read-row）：经主进程统一调度器 FC03（多寄存器行返回 values[]）。 */
  sessionReadRow(
    row: RegisterRowPayload,
    route: RequestRoutePayload,
  ): Promise<Result<number | number[]>>;
  /** 单行写（session-write-row）：经主进程统一调度器 FC0x10；writeVerify 为每表写后回读配置。 */
  sessionWriteRow(
    row: RegisterRowPayload,
    writeVerify?: ReadVerifySettingsPayload,
    route?: RequestRoutePayload,
  ): Promise<Result<WriteOutcomePayload>>;
  /** 全表读取（session-batch-read）：单次往返返回汇总 + 每行结果。 */
  sessionBatchRead(
    batchId: string,
    rows: BatchReadRowPayload[],
    route: RequestRoutePayload,
  ): Promise<Result<SessionBatchReadResponse>>;
  /** Stop pending requests that use a superseded device row configuration. */
  sessionRevokeRows(rowIds: string[]): Promise<Result<null>>;
  /** 取消远程批任务（session-batch-cancel）：未知 batchId 为安全 no-op。 */
  sessionBatchCancel(batchId: string): Promise<Result<null>>;
  sessionUpdatePollingTargets(
    rows: Array<{
      key: string;
      address: number;
      quantity?: number;
      route: RequestRoutePayload;
    }>,
  ): Promise<Result<null>>;
  sessionPollingStart(): Promise<Result<null>>;
  sessionPollingStop(): Promise<Result<null>>;
  sessionTraceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity?: number,
    route?: RequestRoutePayload,
    identity?: TraceIdentity,
  ): Promise<Result<null>>;
  sessionTraceStop(key: string): Promise<Result<null>>;
}

/** VSCode 端 dev 探针快照（打包构建返回禁用错误；仅诊断用，不进 UI 状态源）。 */
export interface VscodeHostDebugState {
  readonly platform: "vscode";
  readonly appVersion: string;
  readonly colorTheme: ColorThemeKind;
  readonly capabilities: PlatformCapabilities;
  /** 会话通信统计（dev/e2e 探针）：comm-log request/response 帧计数。 */
  readonly sessionStats: {
    readonly requestFrames: number;
    readonly responseFrames: number;
  };
}

/**
 * VSCode Webview 侧白名单桥（vscode-bridge 暴露 window.mamepHost，docs/TECH_DESIGN.md §6.3）。
 * 独立于 MamepHostApi 声明（platform 判别值不同），与 MamepHostApi 组成可窄化的判别联合
 * （window.mamepHost: MamepHostApi | VscodeHostApi，App.tsx 按 platform 分支装配）。
 * selectSerialPort 仍保留契约，但扩展宿主该入口返回 capability 错误（能力矩阵如实声明）。
 */
export interface VscodeHostApi extends Omit<MamepHostApi, "platform" | "getDebugState"> {
  readonly platform: "vscode";
  workspaceLoad(): Promise<Result<WorkspaceLoadResponse>>;
  /** 查询当前颜色主题（get-color-theme request kind）。 */
  getColorTheme(): Promise<Result<ColorThemeKind>>;
  /** 开发/测试探针：扩展宿主内部状态（生产构建返回 fail）。 */
  getDebugState(): Promise<Result<VscodeHostDebugState | null>>;

  // ---- VSCode RTU 接线：远程会话 RPC（HostMessage v0）----

  /** 枚举系统串口（serial-enumerate；VSCode 无浏览器授权手势约束，直接返回列表）。 */
  enumerateSerialPorts(): Promise<Result<SerialPortOption[]>>;
  /** 打开并连接远程 RTU 会话（session-connect；portId 为 serial-enumerate 返回的端口）。 */
  sessionConnect(payload: SessionConnectPayload): Promise<Result<null>>;
  sessionDisconnect(): Promise<Result<null>>;
  /** 查询会话状态快照（session-get-state）。 */
  sessionGetState(): Promise<Result<SessionStateResponse>>;
  sessionSetSlaveAddress(slave: number): Promise<Result<null>>;
  /** TCP Unit ID 会话内动态修改（session-set-unit-id）：对后续请求生效。 */
  sessionSetUnitId(unitId: number): Promise<Result<null>>;
  /** 表级 Address Adjust（session-set-address-transform）：host 端会话同步活动表地址变换配置。 */
  sessionSetAddressTransform(config: AddressTransformConfig | null): Promise<Result<null>>;
  /** 加载插件存储（plugin-store-load）：返回已安装插件 + 启用状态。 */
  pluginStoreLoad(): Promise<Result<PluginStoreDataResponse>>;
  /** 保存插件存储（plugin-store-save）：持久化已安装插件清单。 */
  pluginStoreSave(data: PluginStoreDataPayload): Promise<Result<null>>;
  /** Optional for older bridges; missing support must not advertise host contributions. */
  hostPluginState?(check?: StoredSheetCheckRequest): Promise<Result<HostPluginSnapshot>>;
  reloadHostPlugin?(pluginId: string): Promise<Result<HostPluginSnapshot>>;
  /** 单行读（session-read-row）：经 Extension Host 统一调度器 FC03（多寄存器行返回 values[]）。 */
  sessionReadRow(
    row: RegisterRowPayload,
    route: RequestRoutePayload,
  ): Promise<Result<number | number[]>>;
  /** 单行写（session-write-row）：经 Extension Host 统一调度器 FC0x10；writeVerify 为每表写后回读配置。 */
  sessionWriteRow(
    row: RegisterRowPayload,
    writeVerify?: ReadVerifySettingsPayload,
    route?: RequestRoutePayload,
  ): Promise<Result<WriteOutcomePayload>>;
  /** 全表读取（session-batch-read）：单次往返返回汇总 + 每行结果。 */
  sessionBatchRead(
    batchId: string,
    rows: BatchReadRowPayload[],
    route: RequestRoutePayload,
  ): Promise<Result<SessionBatchReadResponse>>;
  /** Stop pending requests that use a superseded device row configuration. */
  sessionRevokeRows(rowIds: string[]): Promise<Result<null>>;
  /** 取消远程批任务（session-batch-cancel）：未知 batchId 为安全 no-op。 */
  sessionBatchCancel(batchId: string): Promise<Result<null>>;
  sessionUpdatePollingTargets(
    rows: Array<{
      key: string;
      address: number;
      quantity?: number;
      route: RequestRoutePayload;
    }>,
  ): Promise<Result<null>>;
  sessionPollingStart(): Promise<Result<null>>;
  sessionPollingStop(): Promise<Result<null>>;
  sessionTraceStart(
    key: string,
    address: number,
    speedMs: number,
    quantity?: number,
    route?: RequestRoutePayload,
    identity?: TraceIdentity,
  ): Promise<Result<null>>;
  sessionTraceStop(key: string): Promise<Result<null>>;
  /** 打开并连接远程 TCP 会话（session-tcp-connect；profile 即连接参数，无串口句柄）。 */
  sessionTcpConnect(payload: SessionTcpConnectPayload): Promise<Result<null>>;
}
