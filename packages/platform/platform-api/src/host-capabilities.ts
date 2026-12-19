import type { PlatformCapabilities } from "@mamep2026/domain";

/**
 * Electron 能力矩阵（扩展 TCP 接线文件持久化）：
 * 串口经 Web Serial API（Renderer navigator.serial，serialPorts:"enumerated" 下拉选择）；
 * Modbus TCP 已接线——会话承载在主进程（Node TCP Adapter + TcpSessionHost），
 * Renderer 经 HostMessage v0 远程代理（modbusTcp:true）；文件持久化经主进程——
 * 主进程应用数据目录版本化 JSON，Renderer 经 workspace-load/save/clear 薄桥（filesystem:"full"）。
 */
export const electronCapabilities: PlatformCapabilities = Object.freeze({
  modbusRtu: true,
  modbusTcp: true,
  serialPorts: "enumerated",
  // 文件持久化：主进程应用数据目录版本化 JSON（filesystem: "full"）。
  filesystem: "full",
  clipboard: true,
  nodePlugins: false,
  webPlugins: true,
  logExport: "save-dialog",
  workspaceImport: "file",
  workspaceExport: "save-dialog",
  // 插件安装入口：主进程 userData plugins.json 持久化，manifest 经 open-text-file 对话框读取。
  pluginInstall: "file",
  // 可执行插件：Web Worker 隔离执行在 Renderer 可用 → executablePlugins: true。
  // 主进程装配宿主侧插件执行面（HostPluginRuntime）——
  // 从 plugins.json 加载「已启用 + same-process」插件，插件 codec/addressTransform 真正生效
  // → hostPlugins: true。
  executablePlugins: true,
  hostPlugins: true,
  // 通信会话在 Main；Renderer 页面生命周期不驱动远程轮询暂停/恢复。
  backgroundLifecycle: false,
  keepAwake: false,
  hardwareBack: false,
  // 协议扩展/表类型：仅列**核心**能力（基础表 codec）；插件贡献（厂商协议 / 自定义
  // 功能码等，用户手动安装）由 Renderer 侧 Host 读取注册表后经 deriveCapabilities 叠加。
  protocolExtensions: [
    "modbus-basic-tables:coil",
    "modbus-basic-tables:discrete-input",
    "modbus-basic-tables:input-register",
  ],
  tableTypes: ["holding-register", "coil", "discrete-input", "input-register"],
});

/**
 * VSCode 端能力矩阵（TCP 接线后）：RTU 经 Extension Host Node Serial Adapter 打通
 * （modbusRtu:true、serialPorts:"enumerated"），Modbus TCP 经 Extension Host Node TCP Adapter
 * TCP is supported. Workspace files use host-selected paths; generic filesystem access remains unavailable.
 */
export const vscodeCapabilities: PlatformCapabilities = Object.freeze({
  modbusRtu: true,
  modbusTcp: true,
  serialPorts: "enumerated",
  filesystem: "unsupported",
  clipboard: true,
  nodePlugins: false,
  webPlugins: true,
  logExport: "save-dialog",
  workspaceImport: "file",
  workspaceExport: "save-dialog",
  // 插件安装入口：Extension Host globalState 持久化，manifest 经 open-text-file 对话框读取。
  pluginInstall: "file",
  // 可执行插件：Web Worker 隔离执行在 Webview 可用 → executablePlugins: true。
  // Extension Host 装配宿主侧插件执行面（HostPluginRuntime）——
  // 从 globalState 加载「已启用 + same-process」插件，插件 codec/addressTransform 真正生效
  // → hostPlugins: true。
  executablePlugins: true,
  hostPlugins: true,
  // 通信会话在 Extension Host；Webview 页面生命周期不驱动远程轮询暂停/恢复。
  backgroundLifecycle: false,
  keepAwake: false,
  hardwareBack: false,
  // 协议扩展/表类型：仅列**核心**能力（基础表 codec）；插件贡献由 Renderer 侧 Host
  // 读取注册表后经 deriveCapabilities 叠加，宿主侧 codec 由 HostPluginRuntime 按插件存储注册。
  protocolExtensions: [
    "modbus-basic-tables:coil",
    "modbus-basic-tables:discrete-input",
    "modbus-basic-tables:input-register",
  ],
  tableTypes: ["holding-register", "coil", "discrete-input", "input-register"],
});
