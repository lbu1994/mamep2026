# VSCode 宿主

## 1. apps/vscode-extension

扩展位于 `apps/vscode-extension/`，命令 `mamep2026.openMainPanel` 打开单实例 Webview。Extension Host 承载 RTU、TCP、工作区、插件和颜色主题桥；Webview 只承载共享 UI，经 HostMessage v0 与宿主通信。能力矩阵如实声明当前 RTU/TCP 与串口枚举能力，UI 按能力隐藏或禁用入口。

### 工程结构与加载模式

- `src/extension.ts` 是扩展激活、面板和生命周期入口；
- `src/ipc.ts` 是可测试的 RPC 分发核心，外部能力通过 `IpcDeps` 注入；
- `src/webview/vscode-bridge.ts` 是 Webview 侧类型化桥；
- 构建任务先用 Vite 生成共享 UI，再复制到 `dist/media/`，最后用 esbuild 生成 Extension Host bundle 和 Webview bridge。

生产模式从 `dist/media/` 加载静态资源，所有资源 URI 经 `asWebviewUri()` 重写，`localResourceRoots` 只允许 media 目录。构建期 CSP 使用 `webview.cspSource`，禁止远程脚本与 `'unsafe-inline'` 脚本，只为 Ant Design CSS-in-JS 放行 `style-src 'unsafe-inline'`。唯一的内联脚本是两条经精确 SHA-256 哈希授权的脚本：插件沙箱引导脚本，以及首屏主题前置脚本；后者的哈希由 bundled CSP 原样保留到 Webview CSP。

首屏主题：扩展生成 HTML 时把 `activeColorTheme` 映射后的 `light` / `dark` 写入根 `<html data-mamep-host-theme>`（`webview/host-theme.ts`）。前置脚本据此在共享 UI 模块加载前着色，且优先于 Webview 启动缓存，使 VSCode 首帧与编辑器主题一致。主题变化后的事件仍经 `color-theme-changed` 推送，只影响面板重建时的首帧。

开发模式仅在 `MAMEP_DEV_URL` 存在时用 iframe 加载 Vite dev server，以复用热更新；iframe 地址携带 `mamepHostTheme=light|dark` 查询参数，由 dev 变换写入根 `<html data-mamep-host-theme>`，与生产注入等价；生产构建不得依赖 dev server，e2e 必须验证本地资源路径、bridge 注入和 CSP 不含 dev 地址。

### Webview RPC 与生命周期

工作区持久化由 Extension Host 的 `VscodeWorkspaceRepository` 提供，使用 VSCode 状态
及用户选定共享文件两个后端。Webview 启动和重启均不访问旧 IndexedDB。加载、保存、备份、
恢复均经 `workspace-*` 消息。存储分工、冲突和恢复见
[VSCode 平台适配](../../adapters/platform-vscode/VSCode适配.md)。

Extension Host 与 Webview 复用平台包中的 HostMessage v0：版本、request/response/event/error、唯一 messageId、Zod payload 和 kind 白名单。错误使用可序列化 `MamepError` 投影，不允许 Webview 传任意方法名。

### RTU 与 TCP 会话

VSCode Webview 不提供 `navigator.serial`，所有连接、协议解析、调度、轮询、Trace、批量读取和写后回读都在 Extension Host 执行。Webview 中的 `VscodeAppHost` 是远程会话代理，不直接持有 Transport 或串口对象。

Extension Host 使用：

- `NodePlatformHost` 打开 Node Serial 或 Node TCP Transport；
- 共享 `SessionHostCore` 承载连接状态、调度、轮询、Trace、批量读取、写后回读、地址变换和设备拔出策略；
- `RtuSessionHost`/`TcpSessionHost` 作为协议装配层，避免为 RTU 和 TCP 复制应用编排；
- HostMessage v0 的会话 request/event 与宿主连接状态桥接。

会话 request 至少包括串口枚举、连接、断开、状态查询、地址/Unit ID 更新、单行读写、批量读取与取消、轮询目标和启停、Trace 启停、表级地址变换同步。事件复用连接状态、通信日志、轮询结果、Trace 样本和应用消息。每个 kind 进入白名单、Zod 校验和穷尽性分发，不在 Webview 暴露任意方法名。

串口选择流程为：

1. Webview 请求 `serial-enumerate`；
2. Extension Host 返回端口元数据；
3. 用户在下拉框选择端口；
4. Webview 暂存端口标识并发送 `session-connect`；
5. Extension Host 使用不可变 RTU profile 快照打开 Transport。

连接设置打开普通串口或 TCP 连接。Extension Host 为两种连接提供当前宿主的 codec 注册表。每笔请求携带表协议，连接期间新激活的插件即可使用。目标 codec 缺失或承载不符时，宿主在发包前拒绝该请求。工作区保留的隐藏表不会阻止用户重新连接。

显式调用 `session-connect` 时仍可用 `protocol` 指定固定协议；该 ID 未注册时返回 `CODEC_NOT_FOUND`。

VSCode 不经过浏览器授权手势，也不调用 Electron 的 `select-serial-port` 授权 kind。TCP 连接使用 `session-tcp-connect` 和 TCP profile；主机、端口和初始 Unit ID 随工作区 profile 恢复，但恢复后仍保持离线。

RTU Slave Address 与 TCP Unit ID 都按表保存。活动表切换时，Webview 按当前协议调用对应会话方法，后续读、写、轮询和 Trace 使用更新后的地址；连接 profile 中的值只作为连接初始值。

全表读取由渲染端生成 `batchId`，随 `session-batch-read` 发送。宿主把活动句柄登记到共享会话核心；`session-batch-cancel` 按 `batchId` 取消，完成、失败、断开或未知 ID 均为安全边界。行结果继续经既有事件流上报，取消命令不新增事件通道。

测试可注入 Extension Host 内 Fake Serial/TCP 工厂，但只允许在开发或测试模式装配，生产扩展不得包含可启用的 Fake 传输。`debug:*` 命令仅用于开发/E2E，生产构建必须关闭。

面板关闭和扩展停用都必须调用会话 dispose，取消未完成请求并断开活动连接，防止串口占用和事件订阅残留。分发 VSIX 时，SerialPort 原生绑定必须与 VSCode Extension Host 的 Node ABI、CPU 架构和平台匹配；扩展开发路径可运行不代表打包产物已完成原生模块验证。

隐藏面板或切换编辑器标签不等于关闭。`retainContextWhenHidden: true` 保留 UI 上下文，
`backgroundLifecycle: false` 保留 Extension Host 中的持续通信；重新可见时推送当前主题。
关闭面板会清除轮询和 Trace 配置，重新打开和 serializer 恢复后保持离线。扩展停用返回
Promise，等待会话释放；宿主插件在扩展停用时注销。完整规则见
[资源释放与生命周期](../lifecycle/资源释放.md)。

颜色主题桥使用：

- request `get-color-theme` 查询当前浅/深主题；
- event `color-theme-changed` 在编辑器主题变化或面板重新可见时推送；
- VSCode 高对比度主题先映射到 dark 基础模式，再由完整主题令牌层覆盖中性色。

主面板采用单实例：重复执行命令只 reveal 现有面板；注册 Webview panel serializer 以支持 VSCode 重载恢复。主题订阅、消息订阅、面板 dispose 和通信释放都必须进入扩展订阅或显式释放路径。恢复工作区后保持离线，不自动发送设备请求。

调试 RPC `debug:get-state` 与扩展内命令 `mamep2026.debug:getPanel` 仅用于开发或 e2e；Webview 不得调用面板引用命令，生产构建必须关闭调试 RPC。

### extension

职责：

- 注册 VSCode 命令；
- 创建 Webview；
- 串口和 TCP 通信；
- 工作区存储；
- 插件装配；
- 监听工作区信任和扩展生命周期；
- 转发结构化事件；
- 在停用时释放连接。

### 宿主插件执行

Extension Host 从 `GlobalStatePluginStore` 读取与 Webview 共用的插件记录，通过 Node 宿主插件运行时装配宿主侧 codec 与地址变换。基础表 codec 仍由核心注册；插件 codec 覆盖在宿主插件注册表上。

宿主只加载已启用、`executionMode: "same-process"` 且在 `resources` 中提供扩展入口的插件。RTU 会话在 Extension Host 中承载，因此插件 codec 和表级地址变换可沿真实 RPC 路径生效。插件集合变化只撤销发生变化的插件本次激活的贡献。其他插件的传输继续运行，卸载或禁用的插件立即失效。

插件 Webview 保存成功后触发宿主同步；保存失败不得同步。扩展停用时注销宿主插件并释放可重建注册表。Webview 不直接加载或执行 Node Host 插件，也不取得插件 entry 或注册表对象。

### 插件资源文件存储

**Base behavior**：`entrySource` 随完整插件记录写入 `globalState`，大型插件增加扩展状态体积。

**Current behavior**：[GlobalStatePluginStore](../../../../apps/vscode-extension/src/plugin-store.ts)
在 `globalState` 的 `mamep2026.plugins.v0` 键保存 `storageVersion: 0` 文件索引。
索引保留 `schemaVersion: 0`、Manifest、启用状态、执行模式、完整性摘要和批准记录；
索引使用 `entryFile` 引用资源文件。存储层将 `JSON.stringify(resources)` 的 UTF-8 字节写入
`globalStorageUri/plugin-sources-v0/<SHA-256>.resources.json`，文件名摘要取自这些字节。
纯清单插件没有资源文件。共享 `PluginStorePort` 和 IPC 传递完整 v0 数据。旧 `.mjs` 文件只供清理，不能作为新版入口。

保存依次执行：

1. 校验并复制调用方快照，同一实例最多接受 32 个未完成保存，按调用顺序执行。
2. 复用内容完全一致的源码；新源码先写入独占的随机临时文件，再重命名为摘要文件名，
   并读回比较。保留 BOM、换行和首尾空白，不更改批准摘要的输入。
3. 所有源码可读后才更新索引；此前保留旧索引和旧源码。索引拒绝写入时尝试恢复旧值，
   避免 Memento 已改变缓存而磁盘写入失败。新旧源码均保留，以便重试或重启恢复。
4. 索引提交后删除不再引用的旧源码。删除失败报告结构化警告
   `PLUGIN_STORE_CLEANUP_FAILED`，索引中的 `obsoleteFiles` 保留待清理引用，后续加载或保存重试。
   清理成功后压缩该列表；清理记录更新失败也报告该警告，不改变已经提交的插件集合。

加载与保存共用实例内队列。无索引时返回空存储。低于 `1.0.0` 时清除应用自存的历史工作区（v1–v11）及插件资产（v1–v7）；自 `1.0.0` 起保留其原文。外部导入文件和已有原文归档始终保留。未知索引版本、内联源码混入文件索引、
非法文件引用或非法清理引用返回 `PLUGIN_STORE_SCHEMA_INVALID`。文件名只接受 64 位小写
十六进制摘要和 `.resources.json` 后缀，拒绝绝对路径、URL 和目录跳转。加载校验文件内容与文件名摘要，
缺失、不可读或摘要不符返回 `PLUGIN_STORE_READ_FAILED`，不改为空插件列表。

源码发布、索引提交或卸载索引更新失败返回 `PLUGIN_STORE_WRITE_FAILED`，宿主不执行保存成功同步。
若索引更新和旧值恢复均失败，当前实例拒绝加载，直到后续保存成功或 Extension Host 重启。
索引已提交但旧文件清理失败时，保存仍成功，禁用和卸载照常撤销运行时；结构化警告进入宿主诊断。
失败期间已经发布的新源码保留在扩展私有目录，不扫描删除没有索引引用的文件，避免删除恢复副本。
文件摘要用于存储一致性检查；恢复执行前仍须检查既有完整性与批准记录。

### webview

职责：

- 渲染共享 React UI；
- 使用类型化 RPC 与扩展宿主通信；
- 适配 VSCode 主题；
- 不直接访问 Node.js；
- 不承担通信队列。
