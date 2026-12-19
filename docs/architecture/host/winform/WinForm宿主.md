# WinForm 宿主（WebView2）

本文记录 `apps/winform` 宿主的长期架构决策、字节传输桥协议、生命周期、能力声明与测试策略。
使用说明与命令见 [apps/winform/README.md](../../../../apps/winform/README.md)。

## 1. 定位与范围

WinForm 宿主在 Windows 原生窗口中内嵌 WebView2，运行 `apps/web` 的 `winform` 构建产物。
与浏览器、Electron、VSCode、Android 共用同一份共享界面代码。

宿主只负责：

- WebView2 容器、虚拟域名资源映射、窗口与图标；
- 字节传输桥（TCP 管道）；
- 保持唤醒（`SetThreadExecutionState`）。

宿主不负责 Modbus 语义、请求调度、CRC、插件执行；这些均在页面 JS 内运行（AGENTS.md §5）。

### 1.1 .NET Framework 运行目标

- **Base behavior：** 宿主目标为 `net8.0-windows`，普通构建依赖机器上安装的 .NET 8 Desktop Runtime。
- **Current behavior：** [宿主项目](../../../../apps/winform/WinFormHost.csproj)目标为 `net481`，产物名为 `Mamep2026.exe`，由系统安装的 .NET Framework 4.8.1 执行。WebView2 Runtime 仍独立提供网页运行能力。
- [入口](../../../../apps/winform/Program.cs)启用视觉样式并设置文本绘制模式；[App.config](../../../../apps/winform/App.config)选择 Framework 4.8.1 和 `PerMonitorV2`，[应用清单](../../../../apps/winform/app.manifest)声明 Windows 10/11 兼容性与普通用户权限。
- `System.Text.Json` 通过 NuGet 提供支持 Framework 的程序集；信封版本、字段、错误码和用户数据目录不变。
- 项目显式设置 `AnyCPU` 并关闭 `Prefer32Bit`；WebView2 包复制 x86、x64、ARM64 原生加载器到各自的 `runtimes` 子目录，控件按当前进程架构加载对应 DLL。避免 SDK 在构建阶段改变默认平台时，EXE 与原生加载器的架构不一致。
- [TCP 管道](../../../../apps/winform/TcpLink.cs)使用带偏移和长度的字节数组读写。连接超时、调用方取消或本地关闭时，取消等待并关闭底层 socket；若底层连接操作稍后失败，读取该异常，避免留下无人观察的任务错误。取消后不取得流，也不启动读循环。

## 2. 关键决策

| 编号 | 决策 | 理由与取舍 |
| ---- | ---- | ---------- |
| D1 | 采用**传输桥模型**（与 Android 同构） | 插件 codec 与地址变换是 JS 代码，C# 无法执行；原生层不得承载 Modbus 语义（AGENTS.md §5）。 |
| D2 | RTU 走**页面内 Web Serial**，不写 C# 串口代码 | P0 门禁已通过：WebView2 弹出原生串口选择器，COM4 授权、打开（9600）、关闭均成功（见第 8 节）。取消路径未测。 |
| D3 | 工作区与插件存储走 **IndexedDB** | 与浏览器、Android 同路径；数据位于 WebView2 用户数据目录 `%LOCALAPPDATA%\mamep2026\WebView2`。不新增存储格式，因此不触发迁移（兼容性门槛见 [兼容性](../../quality/compatibility/兼容性.md#13-持久化兼容与迁移门槛)）。 |
| D4 | 宿主类 `WinFormAppHost` **继承 `BrowserAppHost`**，不复用 `AndroidAppHost` | `vite.config.ts` 的平台宿主边界检查禁止 winform 产物包含 android 宿主文件。代价：TCP 路由逻辑与 Android 相似，见第 9 节的后续项。 |
| D5 | 生产页面经**虚拟 https 域名**加载 | `SetVirtualHostNameToFolderMapping` 提供安全上下文（Web Serial 要求）并使生产 CSP 的 `'self'` 生效；不使用 `file://`。 |
| D6 | 平台判定依赖宿主注入的**版本化标记** | `window.mamepWinForm = { platform: "winform", bridgeVersion: 0 }`。WebView2 通用的 `chrome.webview` 不作为判定依据，避免其他 WebView2 宿主被误判。 |

## 3. 组件与代码位置

| 位置 | 职责 |
| ---- | ---- |
| `apps/winform/Program.cs`、`MainForm.cs` | 入口、窗口、WebView2 初始化、虚拟域名映射、平台标记注入、窗口图标。 |
| `apps/winform/WebViewBridge.cs` | WebView2 胶水层：分发方法、切回 UI 线程发送、管理单条 TCP 连接。 |
| `apps/winform/BridgeProtocol.cs` | 协议纯逻辑：信封解析、参数校验、应答与事件构造（不依赖 WebView2，可单测）。 |
| `apps/winform/TcpLink.cs` | 单条 TCP 字节管道：连接、读循环、写、关闭；错误码与 Android 同源。 |
| `apps/winform/KeepAwake.cs` | 保持唤醒的 Windows 原生调用。 |
| `apps/winform/WinFormHost.csproj` | 构建配置：`ApplicationIcon` 与嵌入资源共用 `assets/icons/icon.ico`；复制 `apps/web/dist-winform` 到输出目录 `web\`。 |
| `tests/winform/` | xUnit 单元测试项目（`pnpm test:winform`）。 |
| `packages/platform/platform-winform/` | 页面侧桥（`webview2-bridge.ts`）、协议 Schema（`webview2-protocol.ts`）、TCP 传输打开（`winform-tcp-platform.ts`）、能力（`winform-capabilities.ts`）、探测（`detect-winform.ts`）。 |
| `apps/web/src/hosts/winform/winform-app-host.ts` | 宿主类：RTU 与通用能力沿用浏览器路径，TCP 路由到本地 `TcpSessionHost`。 |
| `apps/web/src/hosts/factories/winform.ts`、`loader.winform.ts` | 装配工厂与生产构建加载器；缺少 `window.chrome.webview` 时明确失败。 |
| `apps/web/src/platform/platform-detect.ts` | 运行时探测的 `winform` 分支（宿主桥优先，其次 WinForm 标记，最后 Capacitor）。 |

## 4. 字节传输桥协议

信封与 TypeScript 侧 Schema（`webview2-protocol.ts`）同源：

```text
{ channel: "mamep-transport", v: 0, type: "request" | "response" | "event", ... }
```

### 4.1 方法（页面 → 宿主）

| 方法 | 参数 | 说明 |
| ---- | ---- | ---- |
| `openTcp` | `host`（1–255 字符）、`port`（1–65535）、`connectTimeoutMs`（1–600000） | 打开单条 TCP 连接。新连接前先关闭旧连接。 |
| `write` | `data`（base64，1–256 KiB） | 写入字节。无连接时返回 `NOT_OPEN`。 |
| `close` | 无 | 关闭当前连接，幂等。 |
| `setKeepScreenOn` | `enabled`（布尔） | 保持唤醒；失败返回 `KEEP_AWAKE_FAILED`。 |

`listSerialPorts` 与 `openSerial` 不在本桥范围内：页面侧本地拒绝（`UNSUPPORTED_METHOD`），RTU 走页面内 Web Serial。

### 4.2 应答与事件（宿主 → 页面）

- 应答：`{ type: "response", id, ok: true }` 或 `{ ..., ok: false, error: { code, message } }`。
- 事件：`{ type: "event", event: "data" | "closed" | "error", payload }`。
  - `data`：`{ data: base64, bytes }`，读循环整块派发。
  - `closed`：`{ code, message }`，仅远端断开或读错误触发；本地关闭不回调。
  - `error`：页面侧契约违规时由页面侧派发（`BRIDGE_PAYLOAD_INVALID`）。

### 4.3 错误码（与 Android 原生错误码同源）

| 错误码 | 来源 | 页面侧映射 |
| ------ | ---- | ---------- |
| `TCP_CONNECT_FAILED` | 连接失败或超时 | `TCP_CONNECTION_FAILED` |
| `WRITE_FAILED` | 写入失败 | `TCP_CONNECTION_FAILED`（传输层） |
| `REMOTE_CLOSED` | 远端断开（事件） | 连接中断 |
| `CONNECTION_RESET` | 读错误（事件） | 连接中断 |
| `NOT_OPEN` | 未连接时写入 | `TRANSPORT_NOT_OPEN` |
| `BRIDGE_PAYLOAD_INVALID` | 信封或参数非法 | 契约违规，不静默降级 |
| `UNSUPPORTED_METHOD` | 未登记的方法 | 能力错误 |
| `KEEP_AWAKE_FAILED` | `SetThreadExecutionState` 失败 | 调用方记录控制台 |
| `BRIDGE_TIMEOUT`、`BRIDGE_UNAVAILABLE` | 页面侧：超时、`postMessage` 失败 | 桥层错误 |

### 4.4 入站校验规则

- channel 不匹配：忽略（页面其他脚本也可能发消息）。
- 无法关联 `id` 的请求：忽略（无法回包）。
- 能关联 `id` 但结构非法（缺少 `method` 等）：回 `BRIDGE_PAYLOAD_INVALID`。
- 参数超出上限、类型错误、非法 base64：回 `BRIDGE_PAYLOAD_INVALID`。

### 4.5 页面侧时序保证

- 每个请求带 `id`，应答按 `id` 结算；乱序应答互不影响。
- 超时必定 reject（默认 10 秒；`openTcp` 另加连接超时 + 2 秒余量）。
- 迟到应答（已超时或已完成）被忽略，不误配到后续请求。

## 5. 生命周期

启动：窗口创建 → `CoreWebView2Environment`（用户数据 `%LOCALAPPDATA%\mamep2026\WebView2`）→ 注入平台标记 → 建立桥 → 导航到 `https://mamep.local/index.html`。

TCP：

1. `openTcp` 建立连接；成功后先发应答，再启动读循环。这样页面已标记为 open 后才会收到首批字节。
2. 远端断开：宿主发 `closed`（`REMOTE_CLOSED`）；页面 TCP 会话进入 `interrupted` 并自动重连，**不等同于** `disconnected`。
3. 页面主动 `close`：页面先移除监听再发送 `close`，宿主不再回调。

关闭窗口：桥注销消息监听并关闭 TCP 连接。

## 6. 能力声明

以 `browserCapabilities` 为底，仅覆盖下列两项（见 `winform-capabilities.ts`）：

| 能力 | 值 | 说明 |
| ---- | -- | ---- |
| `modbusTcp` | `true` | 宿主 `TcpClient` 经字节桥承担 socket。 |
| `keepAwake` | `true` | 宿主 `SetThreadExecutionState` 实现。 |

其余能力与浏览器一致。`serialPorts` 为 `browser-picker`（无全量枚举）。`executablePlugins` 沿用浏览器声明，尚未在 WinForm 上做运行时探测（见第 9 节）。`browserCapabilities.modbusTcp` 保持 `false`。

## 7. 测试策略

| 层级 | 位置 | 执行入口 | 覆盖 |
| ---- | ---- | -------- | ---- |
| 页面侧协议与桥单测 | `packages/platform/platform-winform/src/*.test.ts` | `pnpm test`（turbo） | Schema 接受与拒绝、乱序应答、超时、迟到应答、closed/error 派发、能力冻结、探测判定、TCP 传输打开与失败映射。 |
| 宿主路由单测 | `apps/web/src/winform-app-host*.test.ts`、`platform-detect.winform.test.ts` | `pnpm test` | TCP 读帧的 FC03 字节（单元号、地址、数量）、`setSlaveAddress`、连接失败、远端断开、订阅取消、dispose；`winform` 平台判定顺序。 |
| 串口参数 | `packages/platform/platform-api/src/serial-parameter-winform.test.ts` | `pnpm test` | 与 Web Serial 适配器限制一致，XON/XOFF 被拒绝。 |
| C# 协议与管道单测 | `tests/winform/*.cs`（xUnit） | `pnpm test:winform` | 信封解析与拒绝、参数边界、base64、应答与事件 JSON 形状、错误码与 Android 同源、TCP 回环（连接、回显、远端断开、本地关闭不回调、连接失败、取消、未连接写入）、保持唤醒。 |

手动或半自动（未纳入自动化）：

- **桥探针**：启动宿主（`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223`），经 DevTools 注入信封请求，对本机回显服务验证 `openTcp` / `write` / `data` / `close`、`setKeepScreenOn`、未知方法错误与关闭后写入的 `NOT_OPEN`。
- **串口选择器**：P0 门禁的人工点选步骤（见第 8 节）。
- **真机**：RTU 真实 COM 口与真实从站设备的 TCP 通信。模拟测试不能替代真机（AGENTS.md §6）。

`pnpm test:winform` 不纳入 `pnpm test`（需要 .NET SDK 8），也不纳入 `pnpm test:all`；按 [测试架构 §1.19](../../quality/testing/测试架构.md#119-winform-宿主测试) 作为专项执行。

## 8. P0 验证结论（Web Serial 门禁）

验证环境：WebView2 Evergreen Runtime `158.0.4370.61`；串口为 com0com 虚拟端口 COM4 / COM5。

| 步骤 | 结果 |
| ---- | ---- |
| 页面为安全上下文（虚拟 https 域名） | 通过 |
| `navigator.serial` 可用 | 通过 |
| 用户手势下调用 `requestPort()` | 弹出 WebView2 原生串口选择器，列出 COM4 与 COM5 |
| 选中 COM4 后 `getPorts()` | 返回一个已授权端口 |
| `port.open({ baudRate: 9600 })` 与 `port.close()` | 均成功 |
| 选择器中点击「取消」 | **未测** |

结论：RTU 采用页面内 Web Serial，不需要 C# 串口代码。

## 9. 已知限制与后续

- **原生文件对话框**：工作区导入导出、通信日志导出仍是浏览器上传与下载（与浏览器一致），未接入原生保存与打开对话框。
- **插件执行能力**：`executablePlugins` 沿用浏览器声明，未做运行时探测（Android 已有探测先例）。需在真机上确认。
- **宿主基类去重**：`WinFormAppHost` 与 `AndroidAppHost` 的 TCP 路由逻辑相似。后续可抽出公共混合宿主基类，两端各自只保留平台装配。该改动跨 Android，需单独确认。
- **取消路径**：串口选择器取消后的错误名尚未记录。
- **UI 级自动化**：目前没有 CDP 驱动 WinForm 页面完成完整连接流程的自动化用例；真机 RTU 与真实设备 TCP 仍为手动验证。

## 10. 相关文档

- [Host 层总则](../总则.md)
- [能力矩阵](../../ports/platform-api/能力矩阵.md)
- [Android 宿主](../android/Android宿主.md)（同构的传输桥模型）
- [测试架构](../../quality/testing/测试架构.md)
- [WinForm 宿主使用说明](../../../../apps/winform/README.md)
