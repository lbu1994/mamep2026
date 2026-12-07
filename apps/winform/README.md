# WinForm（WebView2）宿主

在 Windows 原生窗口中内嵌 WebView2，运行 `apps/web` 的 `winform` 构建产物。界面与浏览器、Electron、
VSCode、Android 共用同一份共享代码。

架构决策、桥协议、生命周期与测试策略见 [WinForm 宿主架构文档](../../docs/architecture/host/winform/WinForm宿主.md)。
本文只描述如何构建、运行、测试与排障。

## 架构速览（传输桥模型，与 Android 同构）

- 会话、调度、Modbus 编解码、CRC 与插件都在页面 JS 内运行；宿主（C#）只提供字节管道与系统能力，不解析 Modbus。
- **RTU**：走页面内 Web Serial。WebView2 会弹出原生串口选择器（P0 已验证，见下文）。
- **TCP**：WebView2 页面无法直连 TCP，因此经字节桥由宿主 `TcpLink`（`TcpClient`）承担 socket。
- **保持唤醒**：`setKeepScreenOn` 由宿主 `SetThreadExecutionState` 实现。
- **图标**：与 Electron / VSCode / Android 共用 `build/icon.ico`（由 `build/AppIcon.svg` 生成），同时作为 exe 图标与窗口图标。

代码位置：

| 文件 | 职责 |
| ---- | ---- |
| `Program.cs`、`MainForm.cs` | 入口、窗口、WebView2 初始化、虚拟域名映射、平台标记注入、窗口图标 |
| `WebViewBridge.cs` | WebView2 胶水层：分发方法、切回 UI 线程发送、管理 TCP 连接 |
| `BridgeProtocol.cs` | 协议纯逻辑：信封解析、参数校验、应答与事件构造（可单测） |
| `TcpLink.cs` | 单条 TCP 字节管道 |
| `KeepAwake.cs` | 保持唤醒的 Windows 原生调用 |
| `WinFormHost.csproj` | 构建配置（图标、嵌入资源、复制页面产物） |

页面侧实现位于 `packages/platform-winform`，宿主装配位于 `apps/web/src/winform-app-host.ts`。

## 前置条件

- **.NET SDK 8**（使用 `dotnet` 命令行构建，**不需要 Visual Studio**）。本机已验证：`8.0.428`。
- **WebView2 Runtime**（Evergreen）。Windows 10/11 通常已预装；缺失时程序启动会弹出初始化失败提示。
- **NuGet 访问**：首次 `restore` 需要访问 nuget.org，拉取 `Microsoft.Web.WebView2 1.0.4370.26`。

## 构建与运行

```powershell
# 生产构建：web --mode winform → apps/web/dist-winform/，再 dotnet build（页面复制到输出目录 web\）
pnpm build:winform

# 仅构建 web 产物
pnpm build:winform-web
```

产物：`apps/winform/bin/Release/net8.0-windows/MamepWinForm.exe`，页面位于同目录的 `web\`。

开发调试（dev server 热更新）：

```powershell
pnpm --filter @mamep2026/web dev
$env:MAMEP_WINFORM_DEV_URL = "http://localhost:5173/"
.\apps\winform\bin\Release\net8.0-windows\MamepWinForm.exe
```

环境变量：

| 变量 | 作用 |
| ---- | ---- |
| `MAMEP_WINFORM_DEV_URL` | 指定页面地址（开发用）；设置后不映射本地资源。 |
| `MAMEP_WINFORM_ASSETS` | 指定静态资源目录（调试用，默认为 exe 同目录的 `web\`）。 |

生产页面经虚拟域名 `https://mamep.local/` 加载（映射到资源目录），不使用 `file://`，因此满足 Web Serial 的
安全上下文要求，也能应用生产 CSP。

## 测试

```powershell
# C# 宿主单元测试（xUnit，apps/winform-tests，53 项）：需要 .NET SDK 8
pnpm test:winform

# 页面侧单元测试（platform-winform、apps/web 宿主路由、platform-api 串口参数）：随 pnpm test 执行
pnpm test
```

- `pnpm test:winform` 不纳入 `pnpm test`，也不纳入 `pnpm test:all`；它是独立的专项，与虚拟串口测试的组织方式相同。
- C# 测试覆盖协议解析与校验、应答与事件的 JSON 形状、错误码（与 Android 同源），以及基于回环端口的 TCP 管道。
- 页面侧测试覆盖桥的乱序应答、超时、迟到应答，以及宿主 TCP 路由写出的 Modbus FC03 字节帧。

手动桥探针（未自动化，用于排查宿主行为）：

1. 设置 `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"` 后启动 exe。
2. 通过 DevTools 协议连接 `http://127.0.0.1:9223/json/list` 中 `https://mamep.local` 的页面目标。
3. 在页面内用信封 `{ channel: "mamep-transport", v: 0, type: "request", ... }` 调用 `window.chrome.webview.postMessage`，
   可验证 `openTcp` / `write` / `data` / `close` / `setKeepScreenOn` 与未知方法错误。

真机验证（RTU 串口与真实从站 TCP）仍需手动执行；模拟测试不能替代真机（AGENTS.md §6）。

## 数据位置

WebView2 用户数据目录固定为 `%LOCALAPPDATA%\mamep2026\WebView2`。工作区与插件存储保存在其中的 IndexedDB 里。
**删除该目录会清除全部工作区与插件数据**；卸载应用不会自动删除它。

## WebView2 Web Serial 验证结论（P0 门禁）

在 WebView2 中验证的结果如下：

- 页面为安全上下文（虚拟 https 域名），`navigator.serial` 可用。
- `navigator.serial.getPorts()` 可调用。
- `navigator.serial.requestPort()`（用户手势触发）会弹出 **WebView2 原生串口选择器**，列出系统串口
  （验证环境中为 com0com 虚拟串口 COM4 / COM5）。
- 在选择器中选中 COM4 并确认后：`getPorts()` 返回已授权端口；`port.open({ baudRate: 9600 })` 与
  `port.close()` 均成功。

**未验证**：在选择器中点「取消」时返回的错误名（待测）。结论：RTU 采用页面内 Web Serial，**不需要 C# 串口代码**。

## 已知限制

- 文件保存与打开目前使用浏览器下载与上传（能力矩阵中 `logExport`、`workspaceImport`、`workspaceExport`
  与浏览器一致），尚未接入原生保存 / 打开对话框。
- 插件执行能力（`executablePlugins`）沿用浏览器能力声明（WebView2 为 Chromium 内核），尚未在 WinForm 中做运行时探测，需在真机上确认。
- `serialPorts` 为 `browser-picker`：没有全量枚举，端口由 WebView2 选择器授权。
- 没有 CDP 驱动 WinForm 页面完成完整连接流程的自动化用例；RTU 真机与真实设备 TCP 仍为手动验证。
