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
- **图标**：与 Electron / VSCode / Android 共用 `assets/icons/icon.ico`（由 `assets/icons/AppIcon.svg` 生成），同时作为 exe 图标与窗口图标。

代码位置：

| 文件 | 职责 |
| ---- | ---- |
| `Program.cs`、`MainForm.cs` | 入口、窗口、WebView2 初始化、虚拟域名映射、平台标记注入、窗口图标 |
| `WebViewBridge.cs` | WebView2 胶水层：分发方法、切回 UI 线程发送、管理 TCP 连接 |
| `BridgeProtocol.cs` | 协议纯逻辑：信封解析、参数校验、应答与事件构造（可单测） |
| `TcpLink.cs` | 单条 TCP 字节管道 |
| `KeepAwake.cs` | 保持唤醒的 Windows 原生调用 |
| `WinFormHost.csproj` | 构建配置（图标、嵌入资源、复制页面产物） |

页面侧实现位于 `packages/platform/platform-winform`，宿主装配位于 `apps/web/src/hosts/winform/winform-app-host.ts`。

## 前置条件

- **构建工具：.NET SDK 8**，使用 `dotnet` 命令行，**不需要 Visual Studio 或单独安装 Developer Pack**。项目通过 `Microsoft.NETFramework.ReferenceAssemblies 1.0.3` 获取 `net481` 编译参考库；它不安装运行环境。
- **运行环境：.NET Framework 4.8.1**。Windows 11 22H2 及后续版本自带；其他受支持的 Windows 版本需要先安装 4.8.1。运行产物不需要 .NET 8 Desktop Runtime 或 SDK。
- **WebView2 Runtime**（Evergreen）。Windows 11 自带，绝大多数 Windows 10 设备已安装；缺失时程序启动会弹出初始化失败提示。
- **NuGet 访问**：首次构建需要访问 nuget.org，获取上述参考库、`Microsoft.Web.WebView2 1.0.4370.26`、`System.Text.Json 10.0.15` 及其依赖。JSON 包使用支持 .NET Framework 的程序集，不要求安装 .NET 10 运行环境。

## 构建与运行

```powershell
# 生产构建：web --mode winform → apps/web/dist-winform/，再 dotnet build（页面复制到输出目录 web\）
pnpm build:winform

# 仅构建 web 产物
pnpm build:winform-web
```

产物：`apps/winform/bin/Release/net481/Mamep2026.exe`，页面位于同目录的 `web\`。

分发时复制整个 `net481` 输出目录，包括 `Mamep2026.exe.config`、依赖 DLL、WebView2 原生加载器目录和 `web\`；不能只复制 EXE。程序可以从其他工作目录启动，页面路径以 EXE 所在目录为准。

宿主显式使用 `AnyCPU`、`Prefer32Bit=false`，由 WebView2 按进程架构选择 `runtimes/win-x86`、`runtimes/win-x64` 或 `runtimes/win-arm64` 中的加载器。分发时不要删除这些目录或手工替换为其他位数的 DLL。

开发调试（dev server 热更新）：

```powershell
pnpm --filter @mamep2026/web dev
$env:MAMEP_WINFORM_DEV_URL = "http://localhost:5173/"
.\apps\winform\bin\Release\net481\Mamep2026.exe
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
# C# 宿主单元测试（xUnit，tests/winform）：使用 .NET SDK 8 构建，在 .NET Framework 4.8.1 上运行
pnpm test:winform

# 启动生产版 EXE，运行主程序和插件的 WebView2 集成测试
pnpm test:e2e:winform

# 仅运行 TCP 场景，仍会先构建插件和宿主
pnpm --filter @mamep2026/e2e-winform test tcp.spec.ts

# 已有最新产物时可直接复测单个文件
pnpm --filter @mamep2026/e2e-winform exec playwright test workspace.spec.ts

# 页面侧单元测试（platform-winform、apps/web 宿主路由、platform-api 串口参数）：随 pnpm test 执行
pnpm test
```

- `pnpm test:winform` 不纳入 `pnpm test`，也不纳入 `pnpm test:all`；它是独立的专项，与虚拟串口测试的组织方式相同。
- C# 测试覆盖协议解析与校验、应答与事件的 JSON 形状、错误码（与 Android 同源），以及基于回环端口的 TCP 管道。
- Framework 连接取消适配还覆盖连接等待期间取消、超时关闭、迟到错误、成功后解除取消监听和原始连接错误保留。本地关闭测试等待读循环实际结束后再检查回调，不使用固定观察延迟。
- 页面侧测试覆盖桥的乱序应答、超时、迟到应答，以及宿主 TCP 路由写出的 Modbus FC03 字节帧。

### WebView2 集成测试

在可交互的 Windows 桌面运行。专项命令先执行 `build:plugins` 和 `build:winform`，
再运行 [主程序用例](../../tests/e2e-winform/tests) 和各插件的 `tests/e2e/winform/`。
测试期间窗口会自动打开和关闭，请勿手动操作。此专项独立于 `pnpm test` 和 `pnpm test:all`。
根命令将日志写入 `test-reports/run-<时间戳>/e2e-winform.log`。

[启动脚本](../../tests/e2e-fixtures/src/winform.ts) 为每个用例创建临时 WebView2 用户目录，
只给测试进程设置调试参数。Playwright 从该目录读取动态调试端口，通过 CDP 连接
`https://mamep.local/index.html`。重启测试在同一用例内保留该目录，结束时关闭窗口、
检查退出码并清理目录。无需预设端口或启动开发服务器。

- TCP 用例通过真实 C# 字节桥连接本机回环从站，逐帧检查读写、Unit ID、取消和重连。
- RTU 用例替换页面的 `navigator.serial`，按含 CRC 的固定报文检查选口取消、单寄存器及范围读写。
- 工作区用例检查 IndexedDB、重启恢复、损坏记录恢复及导入导出。插件用例检查安装授权、
  隔离执行、持久化、卸载和 TCP 地址变换。

若需手动检查桥消息，可另外执行以下步骤。

1. 设置 `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"` 后启动 exe。
2. 通过 DevTools 协议连接 `http://127.0.0.1:9223/json/list` 中 `https://mamep.local` 的页面目标。
3. 在页面内用信封 `{ channel: "mamep-transport", v: 0, type: "request", ... }` 调用 `window.chrome.webview.postMessage`，
   可验证 `openTcp` / `write` / `data` / `close` / `setKeepScreenOn` 与未知方法错误。

真机验证（RTU 串口与真实从站 TCP）仍需手动执行；模拟测试不能替代真机（AGENTS.md §6）。

### net481 迁移验证（2026-12-08）

- 本机为 Windows 11 Enterprise x64，使用 .NET SDK `8.0.428` 构建，.NET Framework 4.8.1 执行。未安装 Developer Pack，编译参考库由 NuGet 提供。
- `pnpm build:winform`：生产页面及资源预算检查通过；迁移后的 C# 构建为零警告、零错误。
- `pnpm test:winform`：64 项通过，无失败、无跳过；执行目标为 `.NETFramework,Version=v4.8.1`。
- `pnpm --filter @mamep2026/platform-winform test --maxWorkers=1`：47 项通过。
- `pnpm --filter @mamep2026/web test src/winform-app-host.test.ts src/winform-app-host.routing.test.ts src/platform-detect.winform.test.ts --maxWorkers=1`：15 项通过。首次并行启动遇到系统虚拟内存不足，改为单工作进程后完成。
- 实际启动 `Mamep2026.exe`，工作目录设为仓库外临时目录，使用独立的 WebView2 用户数据目录。生产页面 `https://mamep.local/index.html` 加载成功，平台标记与 Web Serial API 可用。
- 经真实 WebView2 消息桥验证本机 TCP 打开、写入、字节回显、关闭、关闭后拒绝写入、非法参数和未知方法错误；保持唤醒开启后恢复为关闭。进程加载 `Framework64/v4.0.30319/clr.dll`，未加载 `coreclr.dll`。
- 启动验证发现并修复默认平台推断导致的 WebView2 加载器位数不匹配。修复后重新验证启动和桥通信；验证进程和本机 TCP 服务均已关闭，已有工作区数据未改动。
- 范围限制：以上通信为本机回环；未执行真实设备 RTU/TCP、其他 Windows 版本、x86/ARM64 或多显示器 DPI 切换验证。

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
- 自动化用例不操作系统串口选择器，也不访问物理 RTU 或 TCP 设备。
