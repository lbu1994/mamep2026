# Mamep2026

Mamep2026 是一款面向嵌入式开发和设备调试的跨平台 Modbus 工具，可在浏览器、Electron、VSCode、Android 和 WinForm 中使用同一套界面完成设备连接、寄存器监控与读写操作。

它支持 Modbus RTU/TCP、多标签寄存器表、不连续地址和连续范围读写、单行与全表操作、周期轮询、写后回读、通信日志、数据追踪、工作区保存与导入导出，以及浅色/深色主题和中英文界面。厂商扩展功能通过插件提供，便于在不膨胀核心工具的前提下扩展协议、表类型和数据类型。

## 功能与平台

选中寄存器表，在左侧栏「数据追踪」旁点击「＋」新建配置，可同时查看波形与数据、测量区间，并按条件保存异常前后的样本。操作步骤见 [Trace 使用说明](docs/ref/Trace使用说明.md)。

- 内置保持寄存器、线圈、离散输入和输入寄存器四种表；离散输入和输入寄存器只读。
- 点击顶栏的插头图标或设备名打开连接设置，选择 RTU/TCP 和通信参数。旁边的状态按钮用于连接、断开或重连。当前表的从站地址或 TCP Unit ID 在表格操作栏设置。
- 首次打开时，简体中文环境显示中文，其他环境显示英文。可在「设置 → 外观」切换语言。以后打开时沿用工作区保存的语言。重置工作区会重新识别语言。
- 主题默认「自动适配」，跟随浏览器或系统的浅色和深色设置，VSCode 端跟随编辑器。也可在「设置 → 外观」固定选择浅色（雾蓝灰）或深色（石墨灰）。按 `Ctrl+Alt+T` 会切换到相反的固定主题。要恢复跟随，请重新选择「自动适配」。
- 主题色和字号可单独设置。默认使用标准字号。想多看一些内容可选紧凑，需要放大数字可选大号。设置随工作区保存。
- 桌面侧栏可调整宽度，窄窗口改用抽屉导航；设置、帮助和插件管理通过设置窗口进入。
- 插件可贡献协议、数据类型、地址变换、主题及交互工具；设备工具由宿主统一绘制导航、参数、等宽数据表格和 HEX 视图。

| 平台     | Modbus RTU                                  | Modbus TCP         | 本地工作区保存位置                                 |
| -------- | ------------------------------------------- | ------------------ | -------------------------------------------------- |
| 浏览器   | Web Serial，需支持该 API 的浏览器并授权串口 | 不支持直连         | 当前站点的 IndexedDB                               |
| Electron | 页面侧 Web Serial                           | Main 进程 TCP      | 应用数据目录中的 JSON 文件                         |
| VSCode   | Extension Host 串口                         | Extension Host TCP | 当前工作区状态；空窗口使用全局状态；可绑定共享文件 |
| Android  | 原生 USB-RS485                              | 原生 TCP 字节桥    | WebView 的 IndexedDB                               |
| WinForm  | WebView2 Web Serial                         | C# TCP 字节桥      | WebView2 用户数据目录中的 IndexedDB                |

平台能力并不完全相同：Android 当前未开放工作区导入、导出和通信日志导出；可执行插件需通过当前 WebView 的执行能力探测。上表说明代码支持的路径，不表示每个平台和每种真实设备均已验证。

## 仿真模式

打开「设置 → 工作区 → 进入仿真模式」。浏览器会打开新标签页，桌面宿主会打开独立窗口或面板，Android 打开独立页面。浏览器需要允许弹出页面和使用 Web Locks 的安全上下文。

**原页面仍可与真实设备通信。** 进入仿真不会断开原连接。切到后台时仍遵守各平台的暂停规则。仿真页只使用虚拟设备，关闭页面即可退出。

- 首次进入提供四种基础表。站号 1 的保持寄存器和输入寄存器在地址 0–4 都提供相同的只读动态信号，依次为 Frequency、Voltage、Current、Speed 和 Power。默认的 5 条保持寄存器规则依次为正弦波、随机值、三角波、锯齿波和计数器，周期为 1 秒。另有 2 条规则让离散输入 0、1 定时翻转。保持寄存器 5–9 可独立读写。打开侧栏的 `Signals` 并点击「开始」，可在 5 个独立绘图区查看保持寄存器 0–4。
- 点击顶栏「仿真中」调整响应延迟、异常概率、信号速度和地址规则。时间单位为毫秒。设定的延迟达到请求超时值时，请求会超时。
- 写入值保留到下次进入。清除规则内的手动值可恢复自动生成。重置虚拟设备恢复示例值和规则，保留表格。
- 仿真工作区独立保存。需要重新生成默认示例时，先备份自定义内容，再在仿真页分别执行「设置 → 工作区 → 重置工作区」和「仿真中 → 重置虚拟设备」。前者替换表格和 Trace，后者替换设备值和规则。
- 仿真模式自动加载已安装、已启用且已授权的兼容 Web 插件，支持数据类型、地址转换和[自定义信号生成器](plugins/example-simulation/README.md)。仅在正常页面管理插件。仿真不模拟厂商私有协议、物理串口或 TCP 网络。

## 技术栈

- TypeScript（strict）+ pnpm 11 monorepo + Turborepo。
- React 19、Vite 8、Ant Design 6，五个平台共用界面与领域模型。
- Zustand 管理界面与工作区状态，React Hook Form 和 Zod 负责表单及运行时校验，i18next 提供中英文界面。
- 工作区使用版本化结构和运行时校验，各平台的保存位置见上表。
- Electron 43 提供桌面壳和主进程能力；VSCode 扩展通过 Extension Host 与 Webview 运行共享界面；Android 使用 Capacitor 8、原生 TCP 及 USB-RS485 串口插件；Node 串口由 serialport 13 提供。
- WinForm 使用 .NET Framework 4.8.1 和 WebView2，提供 TCP 字节桥与保持唤醒能力。
- 跨进程与跨平台调用统一使用类型化消息、运行时校验和能力白名单，渲染界面不直接访问 Node.js 或原生设备 API。
- 测试使用 Vitest、React Testing Library、Playwright 和 xUnit，分别提供共享代码、平台宿主、界面及端口联调检查；模拟和虚拟端口检查不能代替物理设备验证。

## 仓库结构

- `apps/web/`：共享界面入口，生成浏览器、Electron Renderer、VSCode、Android 和 WinForm 使用的 UI 产物。
- `apps/electron/`：Electron 主进程与 preload，负责窗口、安全消息桥、TCP 会话和本地工作区持久化。
- `apps/vscode-extension/`：VSCode 扩展与 Extension Host，通过 Webview 加载共享界面并提供宿主侧通信能力。
- `apps/android/`：Capacitor 容器及 Android 原生工程，提供 TCP、USB-RS485、生命周期和应用打包能力。
- `apps/winform/` 为 Windows Forms 与 WebView2 宿主，`tests/winform/` 为 C# 宿主测试，`tests/e2e-winform/` 为 Playwright 集成测试。
- `packages/` 按领域、应用、平台、插件、界面和测试六类组织共享包，详见[项目结构](docs/architecture/总览.md#6-项目结构)。
- `plugins/`：手动安装的扩展，包括协议、工具、示例面板和主题色插件；同类插件可放在分组目录（如 `plugins/memobus/`），每个插件的用途、构建与测试见其目录内的 README。`pnpm build:plugins` 将可安装产物生成到插件自己的 `release/`，并为分组目录生成一个 `<group>/release/<group>-plugins.json` 合并包。
- `config/`：真实设备和自动化联调使用的连接参数。
- `scripts/`：开发、构建、打包、测试编排和质量检查。
- `tools/`：[模拟从站](tools/modbus-slave/README.md)、[串口选择助手](tools/serial-picker-agent/README.md)和 [Electron 串口探针](tools/electron-serial-probe/README.md)。
- `tooling/`：共享 TypeScript 和架构检查配置。
- `assets/icons/`：应用图标。
- `tests/`：验收测试，以及 Web、Electron、VSCode、Android 的端到端测试。

## 常用命令

### 开发与构建

- `pnpm dev`：启动浏览器开发服务器，默认地址为 `http://localhost:5173`。
- `pnpm dev:electron`：启动 Vite 开发服务器，构建 Main/preload 后自动打开 Electron 窗口。
- `pnpm dev:vscode`：构建扩展并启动 VSCode 开发窗口。
- `pnpm dev:slave`、`pnpm dev:electron:slave`、`pnpm dev:vscode:slave`：同时启动对应的开发环境和 Modbus 从站。
- `pnpm build`：构建浏览器版本。
- `pnpm build:electron`：构建 Electron Renderer 及其桌面运行文件。
- `pnpm build:vscode`：构建 VSCode Webview 和 Extension Host。
- `pnpm build:android`：同步 Android 工程并构建调试 APK。
- `pnpm build:android:release`：构建发布 APK 和 AAB；未配置签名材料时生成未签名 APK。
- `pnpm build:winform`：构建共享页面和 WinForm 宿主；`pnpm build:winform-web` 只构建页面。
- `pnpm build:plugins`：构建可安装的外部插件到各自 `release/`，并为分组目录生成 `<group>-plugins.json` 合并包。
- `pnpm preview`：本地预览浏览器构建产物。

### 测试与检查

- `pnpm test`：运行脚本检查与各 workspace 包测试，不包含独立验收、E2E 和 C# 宿主测试。
- `pnpm test:acceptance`：运行核心验收测试。
- `pnpm test:e2e:web`、`pnpm test:e2e:electron`、`pnpm test:e2e:vscode`：分别运行三端端到端测试。Web E2E 使用专用构建和 preview 服务，运行前释放 5173 端口。
- `pnpm test:e2e:android`：连接已授权 Android 真机，运行 TCP 端到端测试。
- `pnpm test:e2e:real`：编排 Web、Electron 和 VSCode 的实际端口联调，默认使用 com0com 串口对和仓库软件从站；缺少环境时输出跳过原因，不代表真实硬件通过。
- `pnpm test:serial:virtual`：运行虚拟串口验证。
- `pnpm test:perf:production`：构建浏览器生产产物，运行系统 Edge 下的性能门禁。
- `pnpm test:winform`：运行 C# 宿主单元测试，需要 .NET SDK 8。
- `pnpm test:e2e:winform` 在 Windows 桌面启动生产版 `Mamep2026.exe`，由 Playwright 操作 WebView2。使用本机 TCP 回环和模拟 Web Serial，无需连接设备，需要可交互的 Windows 桌面。
- `pnpm test:all`：依次运行三端实际端口联调、包测试、私有插件测试、验收、WinForm 宿主单测、Web E2E、生产 Web 性能门禁、Electron/VSCode/WinForm E2E、虚拟串口、lint 和类型检查；失败即停止，仅不包含 Android 真机 E2E。
- `pnpm lint`、`pnpm typecheck`：运行全仓库 ESLint 与 TypeScript 检查。
- `pnpm format`、`pnpm format:check`：格式化或检查格式。

通过根目录日志包装脚本运行的检查写入 `test-reports/run-<时间戳>/`，包含步骤日志和 `summary.json`；全量编排额外生成 `result.json`。`pnpm test:winform` 等直接调用工具的命令不经过该包装。Playwright 使用系统 Edge，不额外下载 Chromium。全量检查的准备条件和 `MAMEP_TEST_ALL_STEPS` 用法见[开发指南](docs/DEVELOPMENT_GUIDE.md)。

## 快速开始

安装 Node.js 和根 `package.json` 指定的 pnpm 版本（当前为 `11.20.0`），在仓库根目录用 PowerShell 执行：

```powershell
pnpm install
pnpm dev
```

打开 `http://localhost:5173` 后，在连接设置中填写实际设备参数。使用 `http://localhost:5173/?mockTransport=1` 可启用模拟 Modbus RTU，无需串口即可体验连接、读写、轮询和追踪。模拟入口只在开发服务器与 E2E 专用构建中启用，正式构建不启用。

浏览器连接需要 Web Serial 和安全上下文，本地开发使用 `localhost`。Electron、VSCode、Android 和 WinForm 均提供 RTU/TCP 连接入口；Android 的 RTU 使用 USB-RS485。

### 启动五个平台

| 端       | 命令                 | 说明                                                                                                   |
| -------- | -------------------- | ------------------------------------------------------------------------------------------------------ |
| 浏览器   | `pnpm dev`           | 在浏览器中打开 `http://localhost:5173`。                                                               |
| Electron | `pnpm dev:electron`  | 自动启动开发窗口；生产构建后可用 `pnpm start:electron` 启动。                                          |
| VSCode   | `pnpm dev:vscode`    | 构建扩展并启动 VSCode 开发窗口，通过 Webview 加载共享界面。                                            |
| Android  | `pnpm build:android` | 需要 JDK 17～24 和 Android SDK；生成调试 APK 后用 `adb install` 安装。                                 |
| WinForm  | `pnpm build:winform` | 构建需要 .NET SDK 8；运行需要 .NET Framework 4.8.1 和 WebView2 Runtime。入口为 `apps/winform/bin/Release/net481/Mamep2026.exe`。 |

### 打包分发

```powershell
pnpm dist:portable        # Windows x64 Electron 免安装版
pnpm dist:vscode          # VSCode 扩展 VSIX
pnpm build:android:release # Android 发布 APK 与 AAB
```

Electron 免安装版生成在 `release/win-unpacked/`，目标电脑无需安装 Node.js 或 pnpm。VSCode 扩展生成在 `release/mamep2026-<version>.vsix`。Android 发布产物位于 `apps/android/android/app/build/outputs/`；配置签名材料后生成已签名 APK，否则生成未签名 APK，AAB 用于应用市场发布。

WinForm 的构建输出位于 `apps/winform/bin/Release/net481/`，包含同目录的 `web/` 页面资源；当前命令执行普通 .NET 构建，不是自包含单文件发布，运行环境与分发说明见 [WinForm 使用说明](apps/winform/README.md)。

### 使用设备描述文件

1. 在设置 → 插件中选择安装插件，打开[电机监测示例](docs/ref/device-examples/motor-monitor.device.json)。核对发布者、版本、地址空间和依赖后确认。独立设备 JSON 无需编译。
2. 打开保持寄存器表，在工具栏的设备列表中选择 Motor monitor，预览已有行的变化。只想先浏览时选择“仅关联”。
3. 在十进制地址栏输入 `1001`，表格会显示范围 `1001–1002`。也可在寄存器浏览器勾选多个项目后添加。Data 保持空白，直到你输入数值或主动读取。
4. 从顶部打开设备管理，可查看寄存器、说明文档和 JSON，单独导出所选设备。导出的文件不含表格数据或连接信息。

手动更新时请核对所有关联表的差异。地址或数量发生变化的行会清空 Data。选择“无”可解除关联并保留当前配置。设备描述不限制调试写入，实际读写仍受表类型和协议限制。编写文件请参考[格式规范](docs/architecture/domain/设备描述文件格式.md)和 [JSON Schema](docs/ref/device-description.schema.json)。Excel 请自行转换为 JSON。

### 安装插件

执行 `pnpm build:plugins` 后，在设置 → 插件中选择插件自己的 `release/` 安装包，或选择分组目录 `release/` 下的合并包（如 `plugins/memobus/release/memobus-plugins.json`），检查所需权限并确认安装。合并包会跳过已安装的插件，只安装缺失项。插件由用户手动安装，构建或启动主程序不会自动安装它们。

可执行插件默认隔离运行；需要同进程运行的插件须由用户明确授权。设备工具复用宿主当前连接，具体协议、操作和设备要求由插件说明。更新插件后需重新导入生成的安装包，主程序更新不会自动替换已安装插件。

### 寄存器表 CSV 导入导出

在需要的表格中打开 **表格 → 导出 CSV…**。默认的简洁模式保存整张表的主行和当前数据。
完整模式还保存表级配置、范围子行及位明细。空行也会保存，搜索和选中状态不影响导出范围。

用 UTF-8 文本编辑器准备文件。例如，以下保持寄存器行表示地址 100、倍率 0.1、显示值 12.3。

```csv
Name,Address(DEC),Data,Type,Comment
Current,100,12.3,unsigned-0.1,电流
```

打开 **表格 → 导入 CSV…**，检查预览中的无效值和忽略列，再确认新建、追加、插入或替换。
新建表沿用当前表的类型。导入只更新本地表格，不向设备写入。可用 Ctrl+Z 撤销一次导入。
完整模式也不保存地址变换，首次通信前请检查实际目标和从站地址。

仅支持 CSV，不支持 XLSX。不建议用 Excel 编辑 CSV。外部软件可能改写范围地址、前导零和长整数，
用户需自行核对文件内容，Mamep 不恢复被改写的数据。Android 当前未开放此功能。
详见[寄存器表 CSV 格式](docs/architecture/application/workspace/寄存器表CSV导入导出.md)。

### 工作区和格式版本

当前主程序版本为 `0.25.2`。正式发布 `1.0.0` 前，工作区、插件存储和安装包使用 `schemaVersion: 0`，插件 API 为 `0.0`。历史工作区 v1～v11 和插件资产 v1～v7 不做自动迁移；当前版本会清除应用自存的这些旧数据。外部导入文件和已有原文归档保留，导入失败不会覆盖当前工作区。具体边界见[持久化兼容规则](docs/architecture/quality/compatibility/兼容性.md)。

### VSCode 工作区存储

默认自动保存到当前 VSCode 工作区；空窗口保存到 VSCode 全局状态。启动直接读取宿主存储，不从旧 IndexedDB 自动迁移工作区，恢复后保持离线。

需要共享表格时，先等待自动保存完成并关闭 Mamep2026 主面板，再从命令面板执行：

- `Mamep2026: Create Shared Workspace File`：创建新的共享文件并绑定。
- `Mamep2026: Open Shared Workspace File`：绑定已有共享文件，采用其中的表格和备注。
- `Mamep2026: Use VSCode Workspace Storage`：复制当前工作区回本地状态并解除绑定，保留共享文件。

完成后重新打开主面板。界面布局、连接配置和插件状态仍留在本地。
共享文件与 Settings 的工作区导入导出文件格式不同；命令仅接受 Extension Host 文件系统中的文件。
遇到外部修改冲突时，先通过 Settings 导出需要保留的编辑，再关闭并重新打开面板加载文件。
损坏文件会进入预览和确认恢复流程，不自动覆盖原文。

## 文档索引

- [开发指南](docs/DEVELOPMENT_GUIDE.md)：环境准备、构建、检查和排障。
- [系统设计总览](docs/architecture/总览.md)：分层、模块和架构文档导航。
- [共享界面](docs/architecture/presentation/ui/共享界面.md)：连接、表格、工具页和响应式布局。
- [插件契约](docs/architecture/ports/plugin-api/插件契约.md)：贡献点、权限和执行接口。
- [Android 使用说明](apps/android/README.md)：构建、安装、签名和设备准备。
- [WinForm 使用说明](apps/winform/README.md)：WebView2 宿主的构建与运行。
- [产品需求](docs/ref/PRD.md)：产品范围与预期行为。
