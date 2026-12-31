# Mamep2026 开发环境与测试指南

插件专属的安装、定向测试与四端运行入口见各插件目录内的 `README.md`；主程序只提供通用
`pages`、`panels`、`settingsPages` 的隔离容器、主题信息和受控能力。

> 本文件收录常用命令、环境排障与测试基础设施说明。
> 开发流程、强制约束与代理完成标准以根 `AGENTS.md` 为准。

## 常用命令

- `pnpm --filter @mamep2026/simulation --filter @mamep2026/example-simulation test` 运行虚拟设备与示例生成器单测。
- `pnpm build:plugins` 后执行 `pnpm --filter @mamep2026/e2e-web exec playwright test --project=functional --workers=1 simulation.spec.ts`。系统 Edge 打开原页和仿真页，检查读写、只读信号、独立存储、Trace 分图、插件自动加载和停用。原页使用测试传输，不访问真实设备。

- `pnpm dev` — 网页端 Vite dev server（http://localhost:5173，apps/web），**不启动 Electron**
- `pnpm dev:electron` — Electron 开发模式（apps/web `vite --mode electron`，主进程/preload 打包到根 `dist-electron/`）；另需 `pnpm start:electron`（`electron .`）启动窗口
- `pnpm build` / `pnpm build:electron` — 构建网页端 / Electron（产物 `apps/web/dist/`）
- `pnpm dist:portable` — 免安装绿色版打包（build:electron → staging 组装 → electron-builder `--dir`，产出 `release/win-unpacked/` 整个文件夹，拷贝即用；配置 `electron-builder.yml` + `scripts/package/package-electron.mjs`）
- `pnpm dist:vscode` — VSCode 扩展 VSIX 打包（build:vscode → staging 组装 release/vscode-extension/ → npm 装 serialport 生产依赖 → vsce package，产出 `release/mamep2026-<version>.vsix`，仅打包不发布；staging 原因与流程见 `scripts/package/package-vscode.mjs` 头注释）
- `pnpm build:vscode` — VSCode 端构建（`node scripts/build/build-vscode.mjs`：`vite --mode vscode` 构建共享 UI → 拷贝到 `apps/vscode-extension/dist/media/` → esbuild 打包扩展宿主 `dist/extension.js` 与 webview bridge `dist/media/vscode-bridge.js`）
- `pnpm build:plugins` — 插件分发产物（插件一律手动安装，需可安装文件）：`node scripts/build/build-plugins.mjs`。动态扫描 `plugins/` 的直接子目录和一层分组子目录（如 `plugins/memobus/<plugin>`），不维护插件名单，也会发现被 Git 忽略的本地插件。按目录名排序，依次选择 `src/build.mjs` 自定义构建、`manifest.json` 纯清单打包、`src/plugin.ts` 可执行插件打包；每个目录只执行第一个匹配项。跳过 `node_modules`、目录链接和没有构建入口的目录，后者输出跳过原因。自定义脚本使用当前 Node.js 执行，工作目录为插件目录，并负责自己的 `release/` 产物与许可文件。通用构建将可执行插件打包为 `<manifest.id>.json`，内含清单、`resources` 资源列表与 SHA-256/UTF-8 摘要；纯清单插件输出不含源码和摘要的版本化 `manifest.json`。最终产物放在各插件的 `plugins/<pluginDirectory>/release/`；分组目录额外生成 `plugins/<group>/release/<group>-plugins.json` 合并包（`format: "mamep-plugin-bundle"`），用于一次安装同组插件。生成目录已被 Git 忽略。任一构建失败立即停止并返回非零状态，先前成功构建的产物保留。**跑浏览器插件相关 e2e 前需先构建**（`test:e2e:web` / `test:e2e:vscode` 已自动先构建）
- `pnpm build:android` — Android 构建（`node scripts/build/build-android.mjs`：web `--mode android` 产物 `apps/web/dist-android/` → `cap sync` → `gradlew assembleDebug`；产出 `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`）。**需 JDK ≤24**（脚本自动探测，见 `apps/android/README.md`）
- `pnpm build:winform` — WinForm（WebView2）构建：`pnpm build:winform-web`（web `--mode winform` → `apps/web/dist-winform/`）+ `dotnet build apps/winform/WinFormHost.csproj`。使用 .NET SDK 8，通过 NuGet 获取 `net481` 参考库，无需 Visual Studio 或单独安装 Developer Pack；产物 `apps/winform/bin/Release/net481/Mamep2026.exe`。运行需 .NET Framework 4.8.1 和 WebView2 Runtime，不需要 .NET 8 Desktop Runtime；分发须保留整个输出目录，详见 `apps/winform/README.md`。
- `pnpm build:android:release` — Android 发布打包：`assembleRelease` + `bundleRelease` → `app-release.apk`（有签名材料）/ `app-release-unsigned.apk`（无）+ `app-release.aab`。签名材料不入库：`apps/android/android/app/keystore.properties`（已 gitignore）或 `MAMEP_ANDROID_KEYSTORE_{PATH,STORE_PASSWORD,KEY_ALIAS,KEY_PASSWORD}`；`--aab-only` 仅产 AAB（见 `apps/android/README.md`「发布打包与签名」）
- `pnpm test:e2e:android` — Android 真机 e2e（Playwright `connectOverCDP` 接 WebView devtools + `adb reverse` 真实 TCP 往返；**需真机 + USB 调试 或 无线调试（`MAMEP_ANDROID_ADB_TARGET=<ip:连接端口>` 自动 `adb connect`）+ 屏幕解锁不熄屏**，无设备即失败不静默跳过；
  **不进 `test:all`**；会先 `pnpm build:plugins` 再构建安装独立测试包 `com.mamep2026.app.e2e`）
- `pnpm lint` — ESLint（全仓）
- `pnpm typecheck` — turbo 全包类型检查（各包 `tsc --noEmit`）
- `pnpm test` — turbo 全包 vitest（各包单测）；排除验收包和四个 E2E 包，验收测试只由 `pnpm test:acceptance` 执行一次
- `pnpm test:plugins` — 只执行 `plugins/*` 和 `plugins/*/*` 的单元与集成测试；使用内存插件存储、注入式宿主、Fake Transport 和 Virtual Clock，不启动浏览器或设备。完整编排已通过 `pnpm test` 包含这些测试，不再追加此步骤。归属与保留的 E2E 见[插件测试分层](testing/插件测试分层.md)。
- `pnpm test:plugins:private` — 动态扫描 `plugins/` 下没有根 `package.json`、不在 pnpm workspace 中的私有插件，以插件目录为 cwd 用共享 `plugins/vitest.config.ts` 逐个运行 `src/` 单测与 `tests/integration/` 测试；未发现私有插件时直接通过。已作为 `pnpm test:all` 的固定步骤执行。
- `pnpm test:all` — 一条命令跑完全量测试，顺序固定：三端真实端口 e2e（浏览器 `web:real` 最先，其次 `electron:real`、`vscode:real`）→ `pnpm test`（单测）→ `test:plugins:private`（私有插件测试）→ `test:acceptance` → `test:winform`（C# 宿主单测）→ mock e2e（`e2e:web`）→ 生产 Web 性能门禁（`test:perf:production`）→ `e2e:electron` / `e2e:vscode` → `e2e:winform`（WebView2 集成测试）→ `test:serial:virtual` → `pnpm lint` → `pnpm typecheck`（**不含 `test:e2e:android`**：需真机硬件，另行手动执行）。每个测试入口互斥：验收用例只运行一次，虚拟串口文件从普通 `platform-node` 单测中排除并只由专项配置运行。real 环节缺环境 SKIP 不失败（`e2e-real.mjs` 退出码 0）；fail-fast（任一环节失败即中断并返回非 0）；浏览器 real 首次需在系统串口选择器手动选 COM4 一次（记录 localStorage 复用）。**运行本命令前不得先运行任何其他指令（如启动服务器、启动从站等）**——前置环境由 `e2e-real.mjs` 统一编排（预检/启停从站/设置 `MAMEP_REAL`）；环境已有手动启动的进程时须先清理（按根 `AGENTS.md` 的测试与验证要求）。
- `pnpm --filter @mamep2026/e2e-web test` — Web E2E 的 `functional` 项目（4 worker 并行）；`pnpm --filter @mamep2026/e2e-web test:timing` — 计时敏感用例（单 worker 串行）。`test:e2e:web` 两者依次执行。Web E2E 的 webServer 每次运行都会先执行 `build:e2e`（`vite build --mode e2e`，产物 `apps/web/dist-e2e`）再用 `vite preview` 提供服务，因此**运行前需先停止占用 5173 端口的 dev server**；测试门控（`?mockTransport=1` 等）仅在 dev 与 `--mode e2e` 中生效，正式产物中恒为关闭。
- `pnpm test:winform` — WinForm 宿主 C# 单元测试（xUnit，`tests/winform`，使用 .NET SDK 8 构建，在 .NET Framework 4.8.1 上执行）：协议解析与校验、应答与事件格式、TCP 管道（回环端口）、取消与超时、保持唤醒。不纳入 `pnpm test`，由 `pnpm test:all` 的固定步骤执行；页面侧 WinForm 测试随 `pnpm test` 执行。详见 `apps/winform/README.md`。
- `pnpm test:e2e:winform` 先构建插件和 WinForm 生产产物，再用 Playwright 操作 WebView2 窗口。需要可交互的 Windows 桌面、.NET SDK 8、.NET Framework 4.8.1 和 WebView2 Runtime。不纳入 `pnpm test`，由 `pnpm test:all` 的固定步骤执行。详见 [WinForm 测试](../apps/winform/README.md#测试)。
- `pnpm test:acceptance` / `pnpm test:e2e:web` / `pnpm test:e2e:electron` / `pnpm test:e2e:vscode` 单独跑对应测试包（e2e:electron 自动先 `build:electron`；e2e:vscode 自动先 `build:vscode`）
- `pnpm test:perf:production` — Web 生产性能回归门禁（系统 Edge + Vite preview；自动构建
  `apps/web/dist`）。Lighthouse 对桌面和移动模拟各串行运行 3 次并校验中位数；Playwright
  验证首屏可交互、Settings 首次打开、1000 行恢复/导入/滚动、普通单元格编辑和 Console
  错误。预算、原始样本、中位数与通过状态写入
  `test-reports/run-<时间戳>/web-performance-baseline.json`；单独在包内执行时写入
  `tests/e2e-web/test-results/`。系统 Edge 不在标准路径时设置 `MAMEP_EDGE_PATH`。
  Lighthouse 固定使用[统一 headless 模式](https://developer.chrome.com/docs/automation-and-testing/headless/)
  （`--headless=new`），避免自动化采样依赖桌面窗口可见性；桌面/移动节流参数、样本数和
  性能预算保持不变。汇总报告的 `metrics.browserMode` 记录运行模式，每次原始 LHR 写入
  同目录的 `lighthouse-<runId>-<formFactor>-<run>.json`，缺失 FCP 等运行失败也保留原始
  报告并使测试失败。比较历史数据时须区分 headful 与 headless 运行模式。
  本地性能采样仅供开发与测试，普通 Settings 默认隐藏。浏览器地址加上
  `?fieldPerformance=1`（已有查询参数时追加 `&fieldPerformance=1`）后，
  在 设置 → 性能 手动开启并导出真实设备字段 INP，再用
  `node scripts/quality/summarize-field-performance.mjs <report.json...> --out <summary.md>`
  汇总；流程见
  [Web 真实设备性能验证](architecture/quality/performance/真实设备验证.md)。
  显示入口不会自动开始采样；开发和生产构建均支持此入口。已有采样启用状态在刷新后
  继续生效，移除 URL 参数只隐藏入口。完成后先关闭 **Collect performance data**，
  再用 **Clear local data** 清空样本。仅运行此专项：
  `pnpm --filter @mamep2026/e2e-web test:perf:production field-performance.spec.ts --reporter=list`。
  若本地代理干扰 preview 探测，先在当前终端执行
  `$env:NO_PROXY = 'localhost,127.0.0.1,::1'`。
- `pnpm test:e2e:real` / `pnpm test:e2e:web:real` / `pnpm test:e2e:electron:real` / `pnpm test:e2e:vscode:real` — 三端「真实端口」e2e（com0com COM4↔COM5 + 真实 RTU/TCP 从站）：`scripts/test/e2e-real.mjs` 统一编排（预检 → 启停从站 → 设 `MAMEP_REAL=1` → 跑对应端 `test:real`）；缺环境 SKIP 不失败；浏览器端启动时需在系统串口选择器手动选 COM4 一次（记录 localStorage 复用）。VSCode real 需先 `pnpm build:vscode`（runner 已处理）
- `pnpm format` / `pnpm format:check` — Prettier

> Android 端：`build:android`（web `--mode android` → `cap sync` → `gradlew assembleDebug`，需 JDK ≤24，详见 `apps/android/README.md`）与 `test:e2e:android`（真机 TCP e2e，需 USB 调试 + 解锁屏幕，**不进 `test:all`**）；不提供 `dev:android`。

### 分阶段复跑

用 `MAMEP_TEST_ALL_STEPS` 指定阶段，仍由同一个 `test:all` 编排脚本准备环境、检查退出码并记录日志。例如只复跑 VSCode 真实端口：

```powershell
$env:MAMEP_TEST_ALL_STEPS = 'test:e2e:vscode:real'
try { pnpm test:all } finally { Remove-Item Env:MAMEP_TEST_ALL_STEPS }
```

每次运行的摘要在 `test-reports/run-*/summary.json`，同目录保留对应阶段的完整日志。核对通信日志时，应在每次请求后检查对应的 TX/RX 字节；默认两行的虚拟列表只渲染当前可见的一段记录。

### RTU 核心表切换与通信日志检查

Web 功能 E2E 默认使用四个并行进程。资源紧张时可在当前 PowerShell 会话设置 `$env:MAMEP_E2E_WEB_WORKERS = "2"`。计时专项始终使用单个进程和同一套预算。

```powershell
pnpm --filter @mamep2026/communication test
pnpm --filter @mamep2026/web exec vitest run src/app-host.test.ts src/host-assembly.test.ts
pnpm --filter @mamep2026/application test basic-table-flows.test.ts rtu-session-host.test.ts tcp-session-host.test.ts
pnpm --filter @mamep2026/e2e-web test basic-tables.spec.ts
```

检查连接后在保持寄存器、线圈、离散输入及输入寄存器之间切表，核对收发日志、
线圈写入与回读、请求串行、路由快照、超时重试、异常响应及只读表写入拒绝。
浏览器专项会构建 E2E 产物并使用系统 Edge，运行前须释放 5173 端口。
这些检查使用模拟传输，不代表真实串口或设备验证。

### 浮点数类型选择定向检查

```powershell
pnpm --filter @mamep2026/ui test RegisterTable.float-type.test.tsx type-split.test.ts
```

用例覆盖桌面与移动布局中的单一浮点数选项、中文显示、2/4 个寄存器的精度映射、
其他数量禁用、原始值解释、单寄存器子行限制、范围编辑失败，以及精度切换的撤销和重做。
旧 `float32` / `float64` 行继续显示统一名称。类型选择器仅在选择十进制时展开倍率子菜单。
这些检查使用 jsdom，不连接设备，也不替代四端生产 E2E 或真机验证。

### 类型与倍率合并定向检查

```powershell
pnpm --filter @mamep2026/ui test RegisterTable.type-scale.test.tsx RegisterTable.float-type.test.tsx RegisterTable.type-support.test.tsx type-split.test.ts column-resize.test.ts
pnpm --filter @mamep2026/ui typecheck
pnpm --filter @mamep2026/e2e-web test type-scale.spec.ts column-sort.spec.ts column-layout-restore.spec.ts row-drag.spec.ts range-row.spec.ts unix-timestamp.spec.ts table-scroll-flicker.spec.ts
```

检查类型菜单与选择器同宽、当前选项标记、十进制倍率二级选项、取消和提交、主行与子行独立编辑、
撤销重做、工作区恢复、旧 Scale 布局忽略，以及插件类型不显示倍率。
浏览器检查使用系统 Edge 和 E2E 构建产物；先释放 5173 端口。
这些检查使用 jsdom 或模拟传输，不代表四端宿主和真实设备验证。

### Electron 和 WinForm TCP 插件专项

```powershell
pnpm --filter @mamep2026/application test tcp-plugin-routing.test.ts tcp-session-host.test.ts
pnpm --filter @mamep2026/platform-api test session-payloads.test.ts
pnpm --filter @mamep2026/ui test request-route.test.ts connection-actions.test.ts RegisterTable.test.tsx
pnpm --filter @mamep2026/e2e-electron test tcp-plugin-routing.spec.ts
pnpm --filter @mamep2026/e2e-winform test plugin.spec.ts -g "hot-installed TCP codec"
```

Electron 命令先构建生产 Electron，再通过真实 Renderer/Preload/Main 和本机 TCP socket
执行专用 MBAP 测试插件。用例从设置页安装并授权插件，创建插件表，连接后验证地址变换、
参数编辑、读写、日志及停用后拒绝新请求；附件 `tcp-plugin-evidence.json` 保存报文和日志。
WinForm 命令在 WebView2 中安装同一测试插件，检查 C# 桥发出的读写帧、地址变换和停用后的表入口。
测试插件位于 `tests/e2e-electron/fixtures/`，不会随应用自动安装。
该检查使用模拟设备，不代表厂商设备验证；会话层使用 Fake Transport 和 Virtual Clock
覆盖批量读取、轮询、Trace、超时重试、取消、撤销及迟到响应。

### 宿主插件状态回传专项

针对性检查入口：

```powershell
pnpm --filter @mamep2026/platform-node test host-plugin-runtime.test.ts
pnpm --filter @mamep2026/plugin-api test host-plugin-state.test.ts plugin-persistence.test.ts
pnpm --filter @mamep2026/platform-api test
pnpm --filter @mamep2026/electron test ipc.test.ts preload.test.ts
pnpm --filter @mamep2026/vscode-extension test ipc.test.ts vscode-bridge.test.ts
pnpm --filter @mamep2026/ui test PluginManagerSection.test.tsx
pnpm --filter @mamep2026/e2e-electron test plugin-host-execution.spec.ts -g "reports host-only"
```

单测覆盖异步激活、超时、失败贡献撤销、独立重试、保存等待、并发保存合并、旧快照丢弃
和界面错误刷新。Electron 专项命令先构建生产产物，再启动实际 Electron；用例通过设置页
安装仅在宿主激活失败的插件，核对错误回传、恢复重试及保存内容保持一致。
该用例不连接真实设备，也不能替代 VSCode Extension Host 或 Android 真机结果。

### 寄存器表格专项性能检查

```powershell
pnpm --filter @mamep2026/e2e-web test:perf:production workspace-restore.spec.ts scroll-visual.spec.ts
pnpm --filter @mamep2026/e2e-web exec playwright test tests/table-scroll-flicker.spec.ts
```

生产计时测试测量目标行首次渲染的耗时，并持续采集长任务，直到所有延迟渲染的控件就绪。
滚动计时在启动对话框关闭后开始，现有时间预算保持不变。
使用 `--repeat-each 3` 可保留三次独立采样，包括失败样本。汇总报告包含全部样本。
`scroll-timings.json` 记录从滚动开始到控件恢复完成期间的长任务起始时间和持续时间。

计时测试关闭 Playwright trace 录制。`retain-on-failure` 仍会录制每次运行，增加截图和
DOM 快照工作，详见
[Playwright 录制说明](https://playwright.dev/docs/best-practices#debugging-on-ci)。
视觉测试保留 `retain-on-failure`，不判定时间预算。诊断时可使用 `--trace on` 运行计时测试；
比较测量结果前，先核对报告中记录的 trace 模式。计时报告还会保留观测到的全部滚动长任务。

独立的视觉测试逐帧采集控件恢复过程，以稳定后的行作为参考，比较行高、文字和图标位置、
控件尺寸与位置、颜色、边框及阴影。场景覆盖 1000 行、上下两个滚动方向、英文浅色与中文
深色布局，以及 125% CSS 缩放。CSS 缩放不等同于真实浏览器缩放测试。
逐帧 JSON 文件和稳定后的截图保存在 Playwright 输出目录中。读取布局会增加采样开销，
因此几何信息采样与性能计时分开执行。

[Event Timing](https://www.w3.org/TR/event-timing/) 不会上报低于 16 ms 最小上报阈值的条目。
单元格编辑报告将缺失条目保留为 `null`，并通过第二次动画帧回调，实测从按下 Enter 到绘制
完成的耗时上界。100 ms 门槛采用两种实测值中的较大值。浏览器不支持 Event Timing 或
缺少真实按键样本时，测试仍然失败。这些浏览器检查不能证明 Electron、VSCode、Android
或真实硬件的性能。

## 寄存器表 CSV 的针对性检查

在仓库根目录运行以下命令。文件语法、地址和类型校验使用独立样例。
[集成测试](../packages/presentation/ui/tests/integration/README.md) 覆盖菜单、文件接口、表格状态和保存恢复。

```powershell
pnpm --filter @mamep2026/register-table exec vitest run src/register-csv
pnpm --filter @mamep2026/ui exec vitest run tests/integration/register-csv
pnpm --filter @mamep2026/platform-api exec vitest run src/host-message
pnpm --filter @mamep2026/electron exec vitest run src/main/ipc.tcp-session.test.ts src/preload/preload.test.ts
pnpm --filter @mamep2026/vscode-extension exec vitest run src/ipc.test.ts src/webview/vscode-bridge.test.ts
```

生产界面检查使用 Web 包的 `build`、`build:electron`、`build:vscode`、`build:winform`。
检查入口预加载列表不包含 CSV 弹窗。上述离线检查不证明原生文件对话框和真实设备行为。

## 插件 codec 撤销的针对性检查

```powershell
pnpm --filter @mamep2026/communication test
pnpm --filter @mamep2026/plugin-api test
pnpm --filter @mamep2026/platform-node exec vitest run src/host-plugin-runtime.test.ts
pnpm --filter @mamep2026/web exec vitest run src/sync-registries.test.ts src/app-host.test.ts src/plugin-authorization.test.ts
```

这些检查使用内存存储、真实单文件模块加载、模拟传输和虚拟时钟，覆盖插件禁用、卸载、
重新启用、同名重装、源码更新、激活失败、宿主释放、同步期间再次保存及旧请求失效。
它们不代表 Electron/VSCode 生产桥、Android 真机或真实串口/TCP 设备验证。

## Android 文本文件通道专项

`MamepFiles` SAF 通道的实现与用例已补齐；本次按用户要求不执行测试、类型检查、构建或
真机验证。待执行任务位于 `ToDoList.md` 首项；当前三个文件能力位保持 `unsupported`。

离线回归入口：

```powershell
pnpm --filter @mamep2026/platform-android exec vitest run src/transport/android-text-file-host.test.ts
pnpm --filter @mamep2026/web exec vitest run src/hosts/android
pnpm --filter @mamep2026/platform-android typecheck
pnpm --filter @mamep2026/web typecheck
pnpm lint
```

桥用例覆盖 JSON/CSV、空文本与取消、版本/字段/URI 拒绝、UTF-8 大小预算、错误映射、
并发拒绝与宿主释放后的迟到响应。原生 `TextFileIoTest` 覆盖独立 UTF-8 字节向量、BOM、
边界长度、无长度流超限、编码错误和读取失败；这些用例不打开 SAF 选择器。

准备受支持 JDK 和完整 SDK 后，先使用既有入口构建 APK，再运行原生单测：

```powershell
pnpm build:android
# Gradle 直接调用使用当前 JAVA_HOME；先按 Android 环境说明设置受支持的 JDK。
Push-Location apps/android/android
try {
  .\gradlew.bat :app:testDebugUnitTest --tests com.mamep2026.app.TextFileIoTest
} finally {
  Pop-Location
}
```

## 插件通信授权的针对性检查

SEC-05 生命周期和配额回归使用以下入口。插件 API 用例使用虚拟计时器和注入端点，
检查加载、激活、停用、心跳、消息/请求限额、旧实例拒绝以及 Host 释放；Node 用例使用
真实 `worker_threads` 检查停用拒绝、永不返回及提前退出。它们不连接设备。

```powershell
pnpm --filter @mamep2026/plugin-api test
pnpm --filter @mamep2026/platform-web exec vitest run src/plugin-remote-runtime.test.ts src/plugin-execution-probe.test.ts src/plugin-sandbox-loader.test.ts
pnpm --filter @mamep2026/platform-node exec vitest run src/plugin-remote-runtime.test.ts src/host-plugin-runtime.test.ts src/plugin-local-runtime.test.ts
pnpm --filter @mamep2026/web exec vitest run src/plugin-preview.test.ts src/plugin-authorization.test.ts src/app-host.test.ts
```

以下用例使用模拟传输、进程内存储或真实浏览器，不连接真实设备。它们分别检查
权限矩阵、运行实例失效、撤销队列请求、安装批准与恢复，以及沙箱的实际浏览器边界。

```powershell
pnpm --filter @mamep2026/plugin-api test
pnpm --filter @mamep2026/application exec vitest run src/plugin-communication.test.ts src/plugin-authorization.test.ts
pnpm --filter @mamep2026/platform-web exec vitest run src/plugin-remote-runtime.test.ts src/plugin-execution-probe.test.ts
pnpm --filter @mamep2026/platform-node exec vitest run src/plugin-remote-runtime.test.ts src/host-plugin-runtime.test.ts
pnpm --filter @mamep2026/web exec vitest run src/plugin-authorization.test.ts src/app-host.test.ts
pnpm --filter @mamep2026/web exec vitest run src/plugin-preview.test.ts
pnpm --filter @mamep2026/ui exec vitest run src/components/PluginManagerSection.test.tsx src/components/SettingsDrawer.test.tsx
pnpm --filter @mamep2026/e2e-web exec playwright test plugin-exec.spec.ts plugin-authorization.spec.ts
```

预览生命周期回归覆盖确认前读写拒绝、取消后连接不恢复请求、重复预览、加载超时、
Host 销毁和确认后重新加载。单测使用模拟端点与模拟设备，不代表真实设备验证。
宿主存储和重启检查使用以下入口：

```powershell
pnpm --filter @mamep2026/electron exec vitest run src/main/plugin-file-store.test.ts
pnpm --filter @mamep2026/vscode-extension exec vitest run src/plugin-store.test.ts
pnpm build:electron
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
pnpm --filter @mamep2026/e2e-electron exec playwright test plugin-host-execution.spec.ts
```

Electron 专项使用独立临时 `userData`，检查真实文件仓储及进程重启；结束后删除该临时目录。
VSCode 存储单测使用 Memento 替身和系统临时目录中的真实文件，检查版本化索引、源码与批准保留、
旧记录迁移、2 MiB 源码重建存储后的加载、路径限制及保存顺序。文件操作注入覆盖目录创建、
写入、替换、读回、索引更新和清理失败；确认失败保留恢复内容，已提交的卸载不因清理警告而报失败。
临时目录在每例结束时删除。这些检查不能代替真实 Extension Host/Webview 运行。
Node 运行时单测检查恢复前的批准拒绝。

### VSCode 双后端工作区专项

宿主仓储用例使用 Memento 替身及系统临时目录中的真实文件；Webview 用例检查只读迁移桥、
已有目标优先、迁移失败和默认宿主接线。命令用例检查文件选择取消、确认取消和面板重开。
这些单测不代表真实 VSCode 状态落盘或原生对话框已通过验证。

```powershell
pnpm --filter @mamep2026/vscode-extension exec vitest run src/workspace-repository.test.ts src/workspace-commands.test.ts src/ipc.test.ts
pnpm --filter @mamep2026/web exec vitest run src/vscode-workspace-repository.test.ts src/vscode-app-host.test.ts src/file-workspace-repository.test.ts
pnpm --filter @mamep2026/platform-api exec vitest run src/host-message.test.ts
pnpm build:vscode
$env:MAMEP_VSCODE_EXECUTABLE = 'C:\Program Files\Microsoft VS Code\Code.exe'
pnpm --filter @mamep2026/e2e-vscode exec playwright test -c playwright.storage.config.ts -g 'workspace host state'
Remove-Item Env:MAMEP_VSCODE_EXECUTABLE
```

生产专项检查真实 Extension Host/Webview 的宿主保存、进程退出重启、已有宿主数据优先于
旧 IndexedDB、旧副本不变和设备保持断开。插件存储隔离用例同时保留非空 IndexedDB 旧副本
供可信驱动比较前后内容，只读探针检查隔离 Worker 无法打开测试数据库或取得宿主桥；不能再用 IndexedDB 是否更新判断当前工作区保存成功。

人工检查共享文件时使用独立 VSCode 工作区：等待保存完成后关闭主面板，分别执行 README 中
三个存储命令；取消文件选择和确认时检查绑定不变。打开第二个工作区绑定同一文件，先由第一个
窗口保存，再在第二个窗口编辑，确认返回冲突且文件保留第一个窗口的内容。
保留第二个窗口需要的编辑后重新打开面板，确认加载新文件并保持离线。
用副本制造坏 JSON、缺失文件和坏 UTF-8，检查恢复预览、原文导出、确认恢复及重置。
记录 VSCode 版本、状态存储范围、路径、原文、备份、响应和清理结果；删除专用测试工作区前
先关闭测试进程。残留 `.mamep-lock` 只能在确认没有写入进程后人工清理。

VSCode 生产存储专项使用以下入口，不需要串口或 TCP 从站：

```powershell
pnpm test:e2e:vscode:storage
# 使用本机 VSCode，避免下载测试版；仅本次 PowerShell 会话生效。
$env:MAMEP_VSCODE_EXECUTABLE = 'C:\Program Files\Microsoft VS Code\Code.exe'
pnpm test:e2e:vscode:storage
Remove-Item Env:MAMEP_VSCODE_EXECUTABLE
```

默认通过 `@vscode/test-electron` 下载 stable，也可用 `MAMEP_VSCODE_VERSION` 指定版本。
集成测试与存储专项共用 `tests/e2e-vscode/.vscode-test` 缓存，同一版本只下载一次。
专项要求支持 `node:sqlite` 的 Node.js，用于退出进程后只读检查真实 `state.vscdb`。
用例位于 [plugin-storage.spec.ts](../tests/e2e-vscode/real/plugin-storage.spec.ts)，
也纳入 `pnpm test:e2e:vscode`，不随真实端口专项重复执行。

测试将当前生产构建复制到独立临时扩展目录，以正常扩展模式启动真实 VSCode；
不使用 `extensionDevelopmentPath`、dev server 或假 Memento。测试要求生产调试 RPC
被拒绝，资源经 VSCode 授权 URI 加载，每次启动保持设备断开。每次恢复检查都完整退出
VSCode，再以同一用户目录启动新进程。源码先由可信测试驱动写入未批准记录，再由真实
`Review permissions` 和安装确认界面创建批准；这一步不覆盖原生文件选择对话框。
测试用户配置固定为 `Light Modern`，并等待插件恢复落定后再操作；工作区比较仍包含主题
字段，避免把宿主默认主题变化误判为插件篡改。

覆盖不透明来源 Worker 的只读探针。它在安装和重启时验证无法打开用于测试的 IndexedDB 数据库、宿主桥不可见；模拟仓储单测验证被拒绝的消息不会触发插件保存、工作区保存或备份。此组合不执行嵌套 Worker 的主动改写尝试。真实宿主仍覆盖工作区与备份内容、
真实 `globalState` 索引和 `globalStorageUri` 源码落盘、正常批准恢复、禁用后重启及重新启用。
大型插件用例在独立测试进程退出后向测试数据库写入旧格式的 2 MiB 内联源码，启动后检查旧索引清除，再次退出并启动确认旧插件不会恢复，也不会在 v0 目录生成源码。磁盘检查同时确认索引不包含
`resources`、文件引用受限且文件摘要一致。可仅运行该例：

```powershell
pnpm build:vscode
pnpm --filter @mamep2026/e2e-vscode test:storage --grep "legacy plugins are discarded"
```

另一组用例单独修改源码、
执行模式、批准及 Manifest，使用顶层 DOM 标记和 Node 文件标记检查恢复前是否执行了
源码，同时保留完整批准的正向对照。篡改由可信测试驱动经真实桥注入，不能作为隔离插件
可写入 `globalState` 或取得 Node 权限的证据；`same-process` 仍属于显式完全信任模式。

日志入口保留在 `test-reports/`。逐次重启 trace、VSCode 日志、存储快照、进程 ID 和清理
记录位于 `tests/e2e-vscode/test-results/plugin-storage/`，JSON 汇总位于同级
`plugin-storage.json`。成功和失败均关闭测试进程并清理临时用户目录，不改动用户的
VSCode 配置。该专项不能代替 Android 真机、串口或 TCP 设备验证。

Android 的 `tests/e2e-android/tests/plugin-runtime.spec.ts` 包含同一攻击入口、工作区与备份
保护、重载及执行模式篡改回归。按 Android 既有准备流程构建当前 APK 后运行该文件。
该套件会安装 APK 并清空测试应用数据，必须使用已准备的测试设备；桌面浏览器结果不能
作为 Android 真机结果。

## 协议插件跨宿主专项

协议插件的构建、单元/集成测试和各端 E2E 命令见对应插件目录内的 README。
公共跨宿主入口保留以下检查，用于验证宿主运行时、生产窗口和存储桥本身：

在仓库根执行：

```powershell
pnpm --filter @mamep2026/platform-node exec vitest run src/host-plugin-runtime.test.ts src/plugin-local-runtime.test.ts
pnpm --filter @mamep2026/vscode-extension exec vitest run src/session-host.test.ts src/ipc.test.ts
pnpm build:plugins
pnpm build:electron
pnpm --filter @mamep2026/e2e-electron exec playwright test tests/plugin-host-execution.spec.ts tests/tcp-plugin-routing.spec.ts --trace on
pnpm build:vscode
$env:MAMEP_VSCODE_EXECUTABLE = "C:/Program Files/Microsoft VS Code/Code.exe"
pnpm --filter @mamep2026/e2e-vscode exec playwright test -c playwright.storage.config.ts -g "TCP plugin codec"
```

Electron 检查 Renderer 贡献与 Main 状态；TCP 场景使用回环端口。VSCode 使用独立用户目录
安装生产扩展，通过真实 Webview 确认宿主错误、贡献隐藏、单插件重试、禁用后重新启用、
重启与卸载；恢复测试只改变临时依赖文件，不改源码或批准。TCP 场景经实际 RPC、
Extension Host 和本机回环端口收发报文，按固定响应检查数据，并核对表级地址变换后的
实际发送地址；禁用后旧会话不得继续发送。所有测试进程与临时用户目录均由夹具清理。

Web/Electron trace 与状态附件位于各自的 `test-results/`；VSCode JSON 报告位于
`tests/e2e-vscode/test-results/plugin-storage.json`，trace、状态、请求和清理附件位于同级
`plugin-storage/`。`pnpm test:e2e:vscode:storage` 会先构建插件与生产扩展，再运行包括
存储隔离在内的全部该配置用例。

Android 的 `tests/e2e-android/tests/plugin-runtime.spec.ts` 保留通用插件运行时用例。
准备已授权真机与 SDK 后，按下方 Android 前置说明执行：

```powershell
pnpm build:plugins
node scripts/build/build-android.mjs --e2e
pnpm --filter @mamep2026/e2e-android exec playwright test tests/plugin-runtime.spec.ts
```

Android 真机未执行时必须保留待办，不能用浏览器或 Node 测试替代。生产窗口测试中的
模拟传输、回环 TCP 和界面贡献也不证明物理串口、厂商设备或 Android 原生桥已验收。

## Data、后台轮询与 VSCode 生命周期专项

在仓库根执行局部回归：

```powershell
pnpm --filter @mamep2026/ui exec vitest run src/components/RegisterTable.data-regression.test.tsx
pnpm --filter @mamep2026/application exec vitest run src/background-suspend.test.ts
pnpm --filter @mamep2026/vscode-extension exec vitest run src/extension.lifecycle.test.ts src/dev-fake-serial.test.ts
pnpm --filter @mamep2026/e2e-web exec playwright test tests/data-polling-lifecycle.spec.ts --headed
```

浏览器用例使用系统 Edge 和开发环境模拟传输，记录请求与响应完成时间，覆盖 Data 编辑与
轮询并行、读失败、关闭回读、Type 切换，以及响应时延变化。
交通记录只保留最近 256 项。
报告和时间线附件位于 `tests/e2e-web/test-results/`。本机代理拦截 localhost 时，在该
PowerShell 会话设置 `$env:NO_PROXY = "localhost,127.0.0.1,::1"`。

VSCode 专项需要先构建生产 Webview；可以显式指定已安装的 Code.exe：

```powershell
pnpm build:vscode
pnpm --filter @mamep2026/e2e-vscode build
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$env:MAMEP_VSCODE_EXECUTABLE = "C:/Program Files/Microsoft VS Code/Code.exe"
$env:MAMEP_E2E_SCOPE = "lifecycle"
node tests/e2e-vscode/scripts/run-e2e.mjs
Remove-Item Env:\MAMEP_E2E_SCOPE
```

宿主专项覆盖隐藏后继续通信、关闭释放轮询与 Trace、重开离线以及等待扩展停用完成。
UI 专项通过真实命令面板执行窗口重载，要求 serializer 自动恢复快照且不连接设备；
随后关闭重开，再检查离线状态。使用隔离用户目录，不修改日常 VSCode 配置。
模拟串口在 UI 专项中设置 40 ms 响应延迟；`MAMEP_FAKE_SERIAL_DELAY_MS` 只影响开发
模拟串口，默认仍为 0，关闭端口会取消尚未交付的响应。
宿主专项用户目录位于同级 `lifecycle-profile/`。

单测另外检查日志/RPC 订阅解除、迟到响应丢弃、插件运行时停用，以及相同值成功读取
覆盖草稿并阻止已排队的旧提交。插件运行时属于扩展：关闭面板不卸载插件，停用扩展才
释放运行时。成功读取时间取 UI 接收结果时刻，显示到秒；它包含宿主桥延迟，不表示设备
采样时间。失败保留最后成功时间，新会话在首次成功读取前显示未知。

上述测试使用模拟设备，不能替代物理串口、TCP 设备或 Android
USB 的实际行为验证；这些剩余验收仍在 `ToDoList.md` 中保留。

## 平台与设备剩余验收专项

Android 平台插件运行时的自动化用例位于 `tests/e2e-android/tests/plugin-runtime.spec.ts`，
覆盖 Blob Worker、WebView 存储隔离、reload 和失败恢复。厂商协议与表格组合的业务验收见
对应插件目录的 README（例如
[MEMOBUS 非连续读写](../plugins/memobus/memobus-reg-non-contiguous-rw/README.md)），包括取消/批准
源码替换、激活失败撤销贡献、健康版本恢复及导入失败保留旧版本。不能用模拟通信或类型检查
代替这些平台装配验证。`ToDoList.md` 只跟踪当前保留的事项。

Android 插件用例增加源码篡改和批准缺失的恢复检查。类型检查与测试发现可在无设备环境执行：

```powershell
pnpm --filter @mamep2026/e2e-fixtures --filter @mamep2026/e2e-electron --filter @mamep2026/e2e-android typecheck
pnpm --filter @mamep2026/e2e-android exec playwright test tests/plugin-runtime.spec.ts --list
```

真实运行命令见用例文档；`--list` 不构建、不安装、不运行设备用例。
Android 真机用例只清空独立测试包的数据。请勿在测试包内保存需保留的工作区和插件。

## Android USB 接收聚合专项

原生回归位于
[UsbReceiveAggregatorTest.kt](../apps/android/android/app/src/test/java/com/mamep2026/app/UsbReceiveAggregatorTest.kt)。
在已按 Android 构建说明准备 JDK、SDK 并完成 Capacitor sync 的环境中，从仓库根运行：

```powershell
Push-Location apps/android/android
try {
  .\gradlew.bat :app:testDebugUnitTest --tests com.mamep2026.app.UsbReceiveAggregatorTest
} finally {
  Pop-Location
}
pnpm --filter @mamep2026/platform-android test
```

原生单测使用可控时钟和回调队列，直接执行生产聚合器，覆盖空闲投递、持续输入、
容量边界、超大分片、调度延迟、关闭清理和旧回调。JS 包单测检查桥事件、错误映射
及传输生命周期。上述检查均属离线验证，不能证明真实 USB 吞吐、拔插或内存表现。

## 环境要点与坑

- 包管理 **pnpm 11**；原生依赖构建白名单在 `pnpm-workspace.yaml` 的 `allowBuilds`。pnpm 会自动往该文件追加占位键，修改时必须检查 YAML 键是否重复。
- 镜像：`.npmrc` 指向 npmmirror；Electron 二进制需 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。
- Electron：入口 `dist-electron/main.js`（根目录，root package.json `main` 指向）；preload 为 `dist-electron/preload.js`（sandbox 下 CJS）；dev 用 `VITE_DEV_SERVER_URL` 加载网页，生产 `loadFile` 指向 `apps/web/dist-electron/index.html`（Electron 模式构建 `base: "./"` + 构建期 CSP meta，渲染器产物独立目录，避免与浏览器构建互相覆盖）。保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。跨边界消息用 HostMessage v0 版本化 Envelope + Zod 校验（`packages/platform/platform-api/src/host-message.ts`），preload 只暴露白名单 `window.mamepHost`（含 dev 探针 `debug:get-state`，打包后禁用）。冒烟验证：`node scripts/test/smoke-electron.mjs`（Playwright + Electron，生产构建路径）。详见 [Electron 宿主](architecture/host/electron/Electron宿主.md)。
- **Electron 串口枚举（Web Serial）关键约束**：`navigator.serial.requestPort()` **必须在用户手势中调用**（点开下拉框 / 点刷新）；在弹窗打开或 effect 中自动枚举会抛 `SecurityError: Must be handling a user gesture`，导致下拉框为空。**origin 归一化**：主进程 `setPermissionCheckHandler` 收到的 `details.securityOrigin` 在 dev 下带尾斜杠（`http://localhost:5173/`），与 `new URL().origin` 生成的 allowlist（无斜杠）精确匹配会失败，设备被拒后 `requestPort` 会 reject `NotFoundError`；`serial-permissions.ts` 的 `normalizeOrigin` 必须对 http(s) 使用 URL origin 归一化，并原样保留 `file://`，修改权限逻辑时不得绕过。完整获取机制（手势→事件转发→下拉选择→callback 回传）见 [Web Serial 适配](architecture/adapters/platform-web/WebSerial适配.md)。fake `navigator.serial` 的 e2e 无法覆盖真实权限和用户手势路径；串口权限类问题必须通过真机验证。
- **E2E 报错先停、看路径**：Playwright 报 `Process failed to launch` 常吞掉真实原因，先看用户端的原生报错弹窗（含完整路径/模块名）。`tests/e2e-electron/tests/` 下的临时 spec 定位仓库根必须用 `path.resolve(import.meta.dirname, "../../..")`（上跳三级），写 `../..` 会报 `Unable to find Electron app at ...\tests\dist-electron\main.js`。遇到报错先停下、让用户提供报错窗口信息再分析；临时诊断文件用完即删、不进正式 suite/typecheck。
- VSCode 插件：webview 当前为 dev 模式（iframe 指向 dev server，`MAMEP_DEV_URL` 可覆盖）；CSP 必须含 `style-src 'unsafe-inline'` 并设置 html/body/iframe 100% 宽高，否则 iframe 缩成 300×150。
- 浏览器自动化测试：**Playwright 使用系统 Edge**（`channel: "msedge"`），不下载 Chromium。工作流见 [浏览器端自动化测试](architecture/quality/testing/浏览器端自动化.md)。
- **Android 构建必须用 JDK ≤ 24**：Capacitor 8 模板固定 Gradle 8.14.3 + AGP 8.13.0，Java 25 构建报 `Unsupported class file major version 69`（Java 25 需 Gradle ≥9.1，AGP 8.x 只配 Gradle 8.x）。命令行由 `scripts/build/build-android.mjs` 探测（`JAVA_HOME` → Android Studio JBR（仅 ≤24）→ `%LOCALAPPDATA%\MamepJdk\jdk-21`，均无则给出安装指引）；Android Studio 内需把 Gradle JDK 手动指到 17/21。
- **Android 真机 e2e 前置（`pnpm test:e2e:android`）**：设备解锁并保持常亮（建议 `adb shell svc power stayon true`）；
  **无线调试下 `svc power stayon` 不生效**：必须先把息屏超时调长（`adb shell settings put system screen_off_timeout 1800000`），否则息屏后应用无法前台化、**WebView devtools socket 不出现**（表象为 `等待 WebView devtools socket 超时`）；
  **不用 `adb logcat`**（部分 OEM 无输出）——断言与诊断一律走 CDP（`adb forward`）；`/proc/net/unix` 的 devtools socket 名带 `@` 前缀（`adb forward localabstract:` 前需剔除）且应用重启后会变。
  另：表格默认行地址为空，e2e 必须先填 Register 地址再读，否则读请求根本不会产生；**插件用例不要点击 Install 按钮**（会拉起设备侧系统文件选择器这一原生 Activity、把 WebView 切到后台），改用 `setInputFiles` 直投隐藏 input。详见 `apps/android/README.md`。
- **vivo/iQOO 的 adb 安装约束**：`adb install -r` 会返回 `INSTALL_FAILED_ABORTED: User rejected permissions`
  且**手机无任何弹窗**，实际是 ROM 静默拒绝**流式安装**；改用 **`adb install -r --no-streaming`**（push 安装）即成功。
  `tests/e2e-android/helpers/adb.ts` 已内置「先非流式、失败回退流式」策略；若两者都失败，检查开发者选项里的「USB 安装」开关。
- dev server 是后台长驻进程，会话中可能被系统清理；测试前先确认 5173 端口，停了就重启 `pnpm dev`。
- **antd v6（6.6）关键差异（写 UI / 测试选择器前必读）**：
  - `Tabs` 活动面板 DOM 类名是 `.ant-tabs-content-active`（**不是** v5 的 `.ant-tabs-tabpane`，v6 无该类名）；页面有两个 Tabs 时选择器必须限定范围（表格用 `.register-table-tabs ...`，否则 BottomPanel 的页签会误匹配）。
  - `Tabs` 的 `+` 新建按钮 `.ant-tabs-nav-add` 在 DOM 里出现两次，可见的在 `.ant-tabs-nav-list` 内，用 `.ant-tabs-nav-list .ant-tabs-nav-add` 定位。
  - 虚拟列表必须使用 `Listy`（`items`+`itemRender`，渲染类 `.ant-listy-item`），不使用 `List`。
  - `Switch` 的 `checkedChildren` / `unCheckedChildren` 渲染为**两个恒在 DOM 的兄弟 span**（`.ant-switch-inner-checked` / `.ant-switch-inner-unchecked`，靠 CSS margin 滑动切换），**不能用可见文本判断开关状态**：单测可断言两个 span 的文本，e2e 一律断言 `aria-checked`（或 `.ant-switch-checked`）；`size="small"` 仍渲染这两个 span（有专用内边距，`1`/`0` 文字正常显示）。
  - 弹窗（Modal）结构用 `.ant-modal-container` / `.ant-modal-body`，没有 `.ant-modal-content`。
  - **侧边栏折叠态 Menu**：折叠态菜单根类名是 `ant-menu-root ant-menu-vertical ant-menu-inline-collapsed`，**不含 `ant-menu-inline`**（展开态规则不会误伤）；antd 用 css 变量给的缩进须在折叠态覆盖（`--ant-menu-item-width: calc(100% - 4px)`、`--ant-menu-item-margin-inline: 2px`，否则图标不在窄条中线）；隐藏折叠态标签（`.anticon + span`）需 **`!important`**——antd 那条规则含元素选择器（特异性 0,4,1）高于同级类选择器组合（0,4,0），不加则计算值仍为 `block`、标签继续占 flex 空间把图标挤左。
  - 弃用/错误用法会导致 dev console.error，破坏 e2e「无 console 错误」断言。
  - 组件测试（`packages/presentation/ui`）用 jsdom，BottomPanel 类组件需包 `<AntApp>`（`App.useApp()`）；`turbo` 跑 typecheck/lint 会进 TUI 备用缓冲区吞输出，用 `$env:TURBO_UI="0"; pnpm typecheck` 流式输出。
- **生产 CSP 与可执行插件**：四端生产产物注入的 CSP 必须**同时**放行 `worker-src 'self' blob:` 与 **`script-src 'self' blob:`**。只放行 `worker-src` 会失败，因为 Worker 内部（以及同进程路径）对 **blob: URL 的动态 `import()`** 由 `script-src` 管控；缺 `blob:` 时报 `Loading the script 'blob:…' violates … "script-src 'self'"`，表现为安装可执行插件时提示 `Failed to load the plugin entry.`（`errors.pluginLoadFailed`）。**dev server 不注入 CSP，e2e-web（dev）无法覆盖该问题**：CSP / 产物类改动必须用生产产物验证（`build:electron` + Electron e2e、`build:vscode` + VSCode e2e）。回归保护：`apps/web/src/security/csp.test.ts`、`apps/vscode-extension/src/webview/prod-csp.test.ts`。
- **宿主侧插件执行面**：宿主（Electron 主进程 / VSCode 扩展宿主）侧插件**只能**经 `PluginStorePort` 加载（`@mamep2026/platform-node/plugin` 的 `HostPluginRuntime`），**不得**在 `main.ts` / `extension.ts` 里静态 import 插件包；`sync()` 按已启用 same-process 插件的 ID 与批准内容摘要比较，变化时先撤销插件 codec 范围，再重建 dataType/addressTransform 注册表（这两个注册表无注销 API，复用旧表会让卸载/禁用插件的变换继续生效）。同步期间的新保存会触发再次读取最新存储。VSCode 的插件 entrySource 存 `globalState`（单插件约 0.5MB，VSCode 会提示 `large extension state detected`，体积大时应落盘）。
- **构建代码分割（懒加载 + rolldown 自动分包）**：四端渲染器共用 `apps/web/vite.config.ts`。应用与 antd 使用 rolldown 自动分包，完整 `react-dom` 包独立成块，浏览器构建另将首屏共用的三个插件贡献模块合并为一次请求，不设置 `maxSize`、不按包内部模块继续切分。历史上 `react` / `antd` / `vendor` 自定义分组曾把 `@ant-design/colors` 基类与子类拆开，导致 Electron 白屏，禁止恢复。纯领域/契约包声明 `sideEffects: false`，antd 组件使用稳定深路径导入；每个 Web 构建都会执行 `scripts/quality/verify-web-bundle-budget.mjs`，要求任一 JS chunk ≤ 400 KiB、首屏 gzip ≤ 450 KiB。UI 侧懒加载使用 `React.lazy` + 每组件独立 `<Suspense>` + `useOpenedOnce` 门控；连接设置在宿主就绪后加载，兼容性/恢复横幅按条件加载。弹窗入口支持悬停和聚焦预取，剩余弹窗在首次指针或键盘操作后空闲预取。**浏览器 dev 不打包**，分包改动必须验证四端生产产物。jsdom 单测里懒加载组件首次挂载要异步等待。
- **平台宿主懒加载边界**：`App.tsx` 先同步渲染启动骨架，首帧后动态加载共享组合根 `host-assembly.ts` / `platform-context.ts`；`loadPlatformHostFactory` 再按平台动态 `import()` 专属宿主。开发服务器使用 `hosts/factories/loader.ts` 做运行时平台探测；生产构建把 `../hosts/factories/loader` 别名到 `loader.browser.ts` / `loader.electron.ts` / `loader.vscode.ts` / `loader.android.ts` / `loader.winform.ts`，只保留共享 Browser Host 与目标平台工厂，Vite 构建会校验其他工厂或 `@capacitor/*` 不得进入产物。Android 探测只走 `@mamep2026/platform-android/detect-android` 纯子路径，禁止从 Android 包根入口导入探测函数；`@capacitor/core` / `@capacitor/app` **只能**从 `hosts/factories/android.ts` 经 `/capacitor`、`/capacitor-files`、`/capacitor-app` 子路径可达。装配取消必须用 `AbortSignal`，并在每个 `await` 后检查 `aborted`。启动骨架由 `useAppStore.hostStatus` 驱动，失败时保持「无 Host 可操作」。首屏字节口径为「HTML + 入口 + `modulepreload` + CSS」。
- **C# 构建报 `MSB4062`（加载 `Microsoft.NET.ProjectData.Tasks.WriteProjectDataSliceTask` 失败，缺 `System.Runtime 10.0.0.0`）**：这是 VS Code C# DevKit 的 ProjectData 写入器被启用后的问题。DevKit 的 `Microsoft.NET.ProjectData.targets` 需要 .NET 10 运行时，而本仓库使用 .NET 8 SDK。命令行构建不需要该写入器，因此 `tools/serial-picker-agent`、`apps/winform`、`tests/winform` 三个项目均在项目文件中设置 `EnableProjectDataOnBuild=false`（项目级值覆盖环境变量）。若在新增的 C# 项目中遇到同样错误，请照此设置。

## 测试约定与测试基础设施

- **测试执行时机由用户决定**：不要求每次变更后都跑测试（尤其耗时较长的 e2e / acceptance）；用户未要求时 AI 不得擅自长时间跑测试，也不得谎报已执行。用户要求测试先行时遵循 TDD / ATDD；要求执行某类测试时按 [AGENTS.md](../AGENTS.md) 的测试与验证要求准备用例。
- Android 真机 e2e 为独立命令 `pnpm test:e2e:android`（需真机 + USB 调试 + 解锁屏幕；无设备即失败不静默跳过），**不进 `pnpm test:all`**（依赖硬件，由用户决定执行时机）。`pnpm build:android` 需 JDK ≤24（脚本自动探测）。
- 包内单测用 vitest（每包 `pnpm test`）；调度测试用 Virtual Clock + FakeTransport（packages/testing/test-kit）。
- Electron 侧单测：`apps/electron`（IPC 校验/分发 + Preload 白名单桥 + Web Serial 权限模块 `serial-permissions.ts`）、`apps/web`（ElectronAppHost 复用浏览器路径：能力翻转、选口/取消、FC03/FC10 闭环、工作区委托）；E2E 在 `tests/e2e-electron/`（Playwright + Electron，`pnpm test:e2e:electron` 自动先 `build:electron` 再启动生产构建窗口断言：preload 白名单桥、能力矩阵、debug 探针、剪贴板、Renderer 安全边界、串口授权 + RTU 读写闭环（fake `navigator.serial` 注入）、无 console 错误、关窗退出）。
- 浏览器端 E2E：Playwright 使用系统 Edge（`channel: "msedge"`），配置在 `tests/e2e-web/playwright.config.ts`；以 `?mockTransport=1` 启用 dev 内置模拟 Modbus RTU 传输（生产构建不启用）。工作流见 [浏览器端自动化测试](architecture/quality/testing/浏览器端自动化.md)。
- dev server 是后台长驻进程，会话中可能被系统清理；测试前先确认 5173 端口，停了就重启 `pnpm dev`。

## 工作区损坏恢复专项检查

```powershell
pnpm --filter @mamep2026/electron exec vitest run src/main/workspace-file-repository.test.ts src/main/ipc.test.ts src/preload/preload.test.ts
pnpm --filter @mamep2026/platform-web exec vitest run src/indexeddb-repository.test.ts
pnpm --filter @mamep2026/platform-api exec vitest run src/host-message.test.ts
pnpm --filter @mamep2026/workspace exec vitest run src/auto-save-coordinator.test.ts
pnpm --filter @mamep2026/ui exec vitest run src/components/RecoveryBanner.test.tsx src/components/SettingsDrawer.test.tsx
pnpm --filter @mamep2026/web exec vitest run src/file-workspace-repository.test.ts src/app-host.test.ts src/electron-app-host.test.ts src/vscode-app-host.test.ts src/android-app-host.test.ts
pnpm build:electron
$env:ELECTRON_RUN_AS_NODE = $null
pnpm --filter @mamep2026/e2e-electron exec playwright test tests/workspace-persistence.spec.ts
# 浏览器用例需要已有 pnpm dev 服务，使用系统 Edge。
pnpm --filter @mamep2026/e2e-web exec playwright test tests/crash-recovery.spec.ts
```

文件仓储用例使用临时目录；IndexedDB 单测使用注入的键值存储；组件测试使用 jsdom。
浏览器 E2E 检查真实 IndexedDB、预览取消和确认恢复；Electron E2E 使用生产 Renderer、
Main/Preload 桥与隔离 `userData`，检查原文字节、预览、导出、确认及重启。
这些检查不连接真实设备，也不能代替 Android 真机或 VSCode 实际 Webview 的平台验收。
`ELECTRON_RUN_AS_NODE` 仅在当前测试终端清除，避免 Electron 被作为 Node 启动。

## Unix 时间戳专项验证

类型约束、UTC 日期编辑、64 位整数回退及测试命令见
[Unix 时间戳验证](testing/Unix时间戳.md)。该专项使用离线数据和模拟传输，不代表真实设备验证。

## 目录和依赖检查

从仓库根执行下列命令。Node.js 使用 24，安装依赖使用根清单指定的 pnpm 版本。

| 命令 | 范围 |
|---|---|
| `pnpm check:structure` | 目录、脚本入口、公开导出、插件发现、工作区边界、文件依赖、未使用项和有效行数 |
| `pnpm check:dependencies` | dependency-cruiser 解析静态、动态和类型引用 |
| `pnpm check:unused` | Knip 检查文件、导出、类型和依赖 |
| `pnpm check:boundaries` | 检查本机工作区，包括本地插件包 |
| `pnpm report:structure` | 在 `test-reports/structure/` 生成 Markdown、JSON 和 Graphviz DOT 文件 |

`pnpm lint` 先运行 ESLint，再调用结构检查。结构检查覆盖版本库和未忽略的新文件，跳过本地私有插件。
运行时依赖和带类型的依赖分别解析。只把静态运行时循环作为错误，动态加载和类型回路列入报告。
同一目录直接包含超过 25 个 JS/TS 文件时给出提示。

### 文件与函数行数

空行和只有注释的行不计入有效行数。同一行同时有代码和注释时计一行。
ESLint 使用 `max-lines` 和 `max-lines-per-function`。
[结构检查](../scripts/lib/size-audit.mjs) 复用 ESLint 计数，并单独统计 CSS。
[行数配置](../tooling/architecture/size-limits.mjs) 按相对路径选择上限。

| 范围 | 文件上限 | 函数上限 |
|---|---:|---:|
| 普通 JS/TS、构建脚本和工具 | 500 | 100 |
| JSX、TSX 和以 `useName` 或 `use-name` 命名的 Hook | 500 | 150 |
| `tests/` 下的代码、`*.test.*`、`*.spec.*` 和 `*.test-utils.*` | 800 | 150，仅提示 |
| CSS | 500 | 不适用 |

文件超限会阻止检查通过。测试函数允许保留完整场景。
其他函数超过上限时，ESLint 给出提示，结构检查会阻止新增超限函数和已有超限函数继续增长。
[长函数基线](../tooling/architecture/size-baseline.json) 按文件路径和函数名记录有效行数。
同名回调按行数从大到小逐个比较，插入空行或移动行号不影响匹配。
拆分后手动降低对应数值或删除已达标条目。禁止为新增问题扩大基线。

`pnpm report:structure` 在 `test-reports/structure/summary.md` 中列出文件排名和超限函数。
`summary.json` 的 `sizes.files` 包含每个文件的有效行数、上限及超限函数位置，
`sizes.warnings` 单列测试函数提示。拆分时保留公开入口、初始化顺序和测试场景，按功能提取内部模块。


[存量清单](../tooling/architecture/baseline.json) 按问题类型、相对路径和目标标识已有问题。新增问题或工具执行失败会使命令返回非零。
移动文件时只转换已有条目的路径。确认问题消除后删除条目。Knip 可能无法识别运行时入口，应先核查宿主启动、Worker、插件和打包配置。
禁止根据报告自动删除代码。

单测与实现相邻，集成测试放在包内 `tests/integration/`。Node 虚拟串口用例位于
`packages/platform/platform-node/tests/integration/serial/`，只通过 `pnpm test:serial:virtual` 执行。
插件 E2E 留在各插件的 `tests/e2e/` 下，Web 平台用例按功能归入 `tests/e2e-web/tests/` 子目录。
