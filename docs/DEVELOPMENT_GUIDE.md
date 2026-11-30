# Mamep2026 开发环境与测试指南

> 本文件收录常用命令、环境排障与测试基础设施说明。
> 开发流程、强制约束与代理完成标准以根 `AGENTS.md` 为准。

## 常用命令

- `pnpm dev` — 网页端 Vite dev server（http://localhost:5173，apps/web），**不启动 Electron**
- `pnpm dev:electron` — Electron 开发模式（apps/web `vite --mode electron`，主进程/preload 打包到根 `dist-electron/`）；另需 `pnpm start:electron`（`electron .`）启动窗口
- `pnpm build` / `pnpm build:electron` — 构建网页端 / Electron（产物 `apps/web/dist/`）
- `pnpm dist:portable` — 免安装绿色版打包（build:electron → staging 组装 → electron-builder `--dir`，产出 `release/win-unpacked/` 整个文件夹，拷贝即用；配置 `electron-builder.yml` + `scripts/package-electron.mjs`）
- `pnpm dist:vscode` — VSCode 扩展 VSIX 打包（build:vscode → staging 组装 release/vscode-extension/ → npm 装 serialport 生产依赖 → vsce package，产出 `release/mamep2026-<version>.vsix`，仅打包不发布；staging 原因与流程见 `scripts/package-vscode.mjs` 头注释）
- `pnpm build:vscode` — VSCode 端构建（`node scripts/build-vscode.mjs`：`vite --mode vscode` 构建共享 UI → 拷贝到 `apps/vscode-extension/dist/media/` → esbuild 打包扩展宿主 `dist/extension.js` 与 webview bridge `dist/media/vscode-bridge.js`）
- `pnpm build:plugins` — 插件分发产物（插件一律手动安装，需可安装文件）：`node scripts/build-plugins.mjs`。可执行插件（address-adjust / custom-function-code / yaskawa-memobus）打包为 `<pluginId>.json`，内含清单、完整源码与 SHA-256/UTF-8 摘要；纯清单插件（面板/主题色）输出不含源码和摘要的版本化 `manifest.json`，产出到 `release/plugins/<pluginId>/`（`release/` 已 gitignore）。**跑浏览器插件相关 e2e 前需先构建**（`test:e2e:web` / `test:e2e:vscode` 已自动先构建）
- `pnpm build:android` — Android 构建（`node scripts/build-android.mjs`：web `--mode android` 产物 `apps/web/dist-android/` → `cap sync` → `gradlew assembleDebug`；产出 `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`）。**需 JDK ≤24**（脚本自动探测，见 `apps/android/README.md`）
- `pnpm build:android:release` — Android 发布打包：`assembleRelease` + `bundleRelease` → `app-release.apk`（有签名材料）/ `app-release-unsigned.apk`（无）+ `app-release.aab`。签名材料不入库：`apps/android/android/app/keystore.properties`（已 gitignore）或 `MAMEP_ANDROID_KEYSTORE_{PATH,STORE_PASSWORD,KEY_ALIAS,KEY_PASSWORD}`；`--aab-only` 仅产 AAB（见 `apps/android/README.md`「发布打包与签名」）
- `pnpm test:e2e:android` — Android 真机 e2e（Playwright `connectOverCDP` 接 WebView devtools + `adb reverse` 真实 TCP 往返；**需真机 + USB 调试 或 无线调试（`MAMEP_ANDROID_ADB_TARGET=<ip:连接端口>` 自动 `adb connect`）+ 屏幕解锁不熄屏**，无设备即失败不静默跳过；
  **不进 `test:all`**；会先 `pnpm build:plugins` 再构建安装 debug APK）
- `pnpm lint` — ESLint（全仓）
- `pnpm typecheck` — turbo 全包类型检查（各包 `tsc --noEmit`）
- `pnpm test` — turbo 全包 vitest（各包单测）；排除验收包和四个 E2E 包，验收测试只由 `pnpm test:acceptance` 执行一次
- `pnpm test:business` — 非插件 E2E 下沉后的定向单元、组件与宿主集成测试；使用 Fake Transport、Virtual Clock 和受控宿主，不启动浏览器或设备。文件计划见 `scripts/lib/business-test-plan.mjs`，迁移映射和耗时记录见[非插件测试分层](testing/非插件测试分层.md)。完整编排已通过 `pnpm test` 包含这些文件，不再追加此步骤。
- `pnpm test:plugins` — 只执行 `plugins/*` 的单元与集成测试；使用内存插件存储、注入式宿主、Fake Transport 和 Virtual Clock，不启动浏览器或设备。完整编排已通过 `pnpm test` 包含这些测试，不再追加此步骤。归属与保留的 E2E 见[插件测试分层](testing/插件测试分层.md)。
- `pnpm test:all` — 一条命令跑完全量测试，顺序固定：三端真实端口 e2e（浏览器 `web:real` 最先，其次 `electron:real`、`vscode:real`）→ `pnpm test`（单测）→ `test:acceptance` → mock e2e（`e2e:web`）→ 生产 Web 性能门禁（`test:perf:production`）→ `e2e:electron` / `e2e:vscode` → `test:serial:virtual` → `pnpm lint` → `pnpm typecheck`（**不含 `test:e2e:android`**：需真机硬件，另行手动执行）。每个测试入口互斥：验收用例只运行一次，虚拟串口文件从普通 `platform-node` 单测中排除并只由专项配置运行。real 环节缺环境 SKIP 不失败（`e2e-real.mjs` 退出码 0）；fail-fast（任一环节失败即中断并返回非 0）；浏览器 real 首次需在系统串口选择器手动选 COM4 一次（记录 localStorage 复用）。**运行本命令前不得先运行任何其他指令（如启动服务器、启动从站等）**——前置环境由 `e2e-real.mjs` 统一编排（预检/启停从站/设置 `MAMEP_REAL`）；环境已有手动启动的进程时须先清理（按根 `AGENTS.md` 的测试与验证要求）。
- `pnpm test:acceptance` / `pnpm test:e2e:web` / `pnpm test:e2e:electron` / `pnpm test:e2e:vscode` 单独跑对应测试包（e2e:electron 自动先 `build:electron`；e2e:vscode 自动先 `build:vscode`）
- `pnpm test:perf:production` — Web 生产性能回归门禁（系统 Edge + Vite preview；自动构建
  `apps/web/dist`）。Lighthouse 对桌面和移动模拟各串行运行 3 次并校验中位数；Playwright
  验证首屏可交互、Settings 首次打开、1000 行恢复/导入/滚动、普通单元格编辑和 Console
  错误。预算、原始样本、中位数与通过状态写入
  `test-reports/run-<时间戳>/web-performance-baseline.json`；单独在包内执行时写入
  `tests/e2e-web/test-results/`。系统 Edge 不在标准路径时设置 `MAMEP_EDGE_PATH`。
  本地性能采样仅供开发与测试，普通 Settings 默认隐藏。浏览器地址加上
  `?fieldPerformance=1`（已有查询参数时追加 `&fieldPerformance=1`）后，
  在 Settings → General 手动开启并导出真实设备字段 INP，再用
  `node scripts/summarize-field-performance.mjs <report.json...> --out <summary.md>`
  汇总；流程见
  [Web 真实设备性能验证](architecture/quality/performance/真实设备验证.md)。
  显示入口不会自动开始采样；开发和生产构建均支持此入口。已有采样启用状态在刷新后
  继续生效，移除 URL 参数只隐藏入口。完成后先关闭 **Collect performance data**，
  再用 **Clear local data** 清空样本。仅运行此专项：
  `pnpm --filter @mamep2026/e2e-web test:perf:production field-performance.spec.ts --reporter=list`。
  若本地代理干扰 preview 探测，先在当前终端执行
  `$env:NO_PROXY = 'localhost,127.0.0.1,::1'`。
- `pnpm test:e2e:real` / `pnpm test:e2e:web:real` / `pnpm test:e2e:electron:real` / `pnpm test:e2e:vscode:real` — 三端「真实端口」e2e（com0com COM4↔COM5 + 真实 RTU/TCP 从站）：`scripts/e2e-real.mjs` 统一编排（预检 → 启停从站 → 设 `MAMEP_REAL=1` → 跑对应端 `test:real`）；缺环境 SKIP 不失败；浏览器端启动时需在系统串口选择器手动选 COM4 一次（记录 localStorage 复用）。VSCode real 需先 `pnpm build:vscode`（runner 已处理）
- `pnpm format` / `pnpm format:check` — Prettier

> Android 端：`build:android`（web `--mode android` → `cap sync` → `gradlew assembleDebug`，需 JDK ≤24，详见 `apps/android/README.md`）与 `test:e2e:android`（真机 TCP e2e，需 USB 调试 + 解锁屏幕，**不进 `test:all`**）；不提供 `dev:android`。

### Electron TCP 插件消费专项

```powershell
pnpm --filter @mamep2026/application test tcp-plugin-routing.test.ts tcp-session-host.test.ts
pnpm --filter @mamep2026/platform-api test session-payloads.test.ts
pnpm --filter @mamep2026/ui test request-route.test.ts connection-actions.test.ts RegisterTable.test.tsx
pnpm --filter @mamep2026/e2e-electron test tcp-plugin-routing.spec.ts
```

最后一条命令先构建生产 Electron，再通过真实 Renderer/Preload/Main 和本机 TCP socket
执行专用 MBAP 测试插件。用例从设置页安装并授权插件，创建插件表，连接后验证地址变换、
参数编辑、读写、日志及停用后拒绝新请求；附件 `tcp-plugin-evidence.json` 保存报文和日志。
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
pnpm --filter @mamep2026/platform-android exec vitest run src/android-text-file-host.test.ts
pnpm --filter @mamep2026/web exec vitest run src/android-app-host.test.ts src/android-capabilities-probe.test.ts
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

按 [AF-01～AF-11](../tests/manual/android-text-files.md)在独立测试候选构建中完成 SAF、
导入预览、工作区/CSV 保存、取消、权限拒绝、I/O 失败、生命周期及清理闭环，并保存独立
文件内容证据。只有完成实际选取、保存及取消闭环后，才将正式
`workspaceImport`、`workspaceExport`、`logExport` 改为 `file`，同步调整能力门控断言及文档。
不得用测试桥、类型检查或 Web 构建结果替代 Android 证据。

## 插件通信授权的针对性检查

SEC-05 生命周期和配额回归使用以下入口。插件 API 用例使用虚拟计时器和注入端点，
检查加载、激活、停用、心跳、消息/请求限额、旧实例拒绝以及 Host 释放；Node 用例使用
真实 `worker_threads` 检查停用拒绝、永不返回及提前退出。它们不连接设备。

```powershell
pnpm --filter @mamep2026/plugin-api test
pnpm --filter @mamep2026/platform-web exec vitest run src/plugin-remote-runtime.test.ts src/plugin-execution-probe.test.ts src/plugin-sandbox-loader.test.ts
pnpm --filter @mamep2026/platform-node exec vitest run src/plugin-remote-runtime.test.ts src/host-plugin-runtime.test.ts src/plugin-local-runtime.test.ts
pnpm --filter @mamep2026/web exec vitest run src/plugin-preview.test.ts src/plugin-authorization.test.ts src/app-host.test.ts
pnpm build
$env:NO_PROXY = 'localhost,127.0.0.1,[::1]'
pnpm --filter @mamep2026/e2e-web exec playwright test -c playwright.plugin-production.config.ts --grep 'SEC-05'
```

生产浏览器专项检查实际 Worker 在停用挂起、停用抛错、激活挂起、激活后死循环及消息
洪泛后退出，并检查故障禁用状态在页面重载后保留。该结果不能代替 Electron、VSCode、
Android 宿主或真实设备结果，也不证明浏览器具有单 Worker 堆内存硬上限。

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
pnpm build
$env:NO_PROXY = 'localhost,127.0.0.1,[::1]'
pnpm --filter @mamep2026/e2e-web exec playwright test -c playwright.plugin-production.config.ts
```

预览生命周期回归覆盖确认前读写拒绝、取消后连接不恢复请求、重复预览、加载超时、
Host 销毁和确认后重新加载。单测使用模拟端点与模拟设备，不代表真实设备验证。
生产浏览器用例使用系统 Edge 检查实际 Worker 退出及关闭 Settings 时的回收。

生产专项使用 18474 端口和系统 Edge，检查生产 CSP 下使用精确哈希授权的沙箱引导脚本。
设置 `NO_PROXY` 是为了避免环境 HTTP 代理把未监听的本地端口误判为可访问服务。
运行前先构建当前源码。浏览器检查不能代替 Electron、VSCode、Android 宿主运行或
真实 RTU/TCP 设备验证。设计说明见[插件通信授权](architecture/ports/plugin-api/插件通信授权.md)。

SEC-02 存储回归复用上述浏览器生产专项，覆盖 IndexedDB 打开、枚举、删除、嵌套
Worker、伪造存储消息、工作区及备份内容、源码/执行模式/批准变化后的重载。
工作区重载会触发自动保存，因此重载前后比较全部内容时仅排除工作区顶层 `updatedAt`；
插件记录及批准摘要仍逐字段比较。Cache Storage 在部分不透明来源中不暴露；若存在，
则必须拒绝访问。IndexedDB 必须返回 `SecurityError`，其他异常不计为隔离成功。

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
作为攻击目标，并检查宿主工作区不变；不能再用 IndexedDB 是否更新判断当前工作区保存成功。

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

覆盖不透明来源 Worker 及嵌套 Worker 的存储拒绝、伪造存储消息、工作区与备份内容、
真实 `globalState` 索引和 `globalStorageUri` 源码落盘、正常批准恢复、禁用后重启及重新启用。
大型插件用例在独立测试进程退出后向测试数据库写入旧格式的 2 MiB 内联源码，启动后检查迁移，
再次完整退出并启动检查文件恢复，最后卸载并检查源码删除。磁盘检查同时确认索引不包含
`entrySource`、文件引用受限且文件摘要一致。可仅运行该例：

```powershell
pnpm build:vscode
pnpm --filter @mamep2026/e2e-vscode test:storage --grep "large legacy plugin"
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

## 厂商协议插件跨宿主专项

本专项使用可安装的 MEMOBUS 插件源码，保留用户确认的 `same-process` 授权流程。
插件内部测试通过内存存储、Fake Transport 和 Virtual Clock 检查启停、卸载、源码替换、
失败隔离、能力快照、迟到响应及旧会话撤销；这些是离线证据，不替代设备通信结果。
MEMOBUS 仅支持 RTU。TCP 正向链路使用显式声明 `transport: "tcp"` 的独立测试插件，
不能将其结果描述为 MEMOBUS 支持 TCP。浏览器不开放直连 TCP。

在仓库根执行：

```powershell
pnpm --filter @mamep2026/yaskawa-memobus-67h-010dh-010eh test
pnpm --filter @mamep2026/platform-node exec vitest run src/host-plugin-runtime.test.ts src/plugin-local-runtime.test.ts
pnpm --filter @mamep2026/vscode-extension exec vitest run src/session-host.test.ts src/ipc.test.ts
pnpm build:plugins
pnpm build
$env:NO_PROXY = "localhost,127.0.0.1,::1"
pnpm --filter @mamep2026/e2e-web exec playwright test -c playwright.plugin-production.config.ts vendor-plugin.spec.ts --trace on
pnpm build:electron
pnpm --filter @mamep2026/e2e-electron exec playwright test tests/plugin-host-execution.spec.ts tests/tcp-plugin-routing.spec.ts --trace on
pnpm build:vscode
$env:MAMEP_VSCODE_EXECUTABLE = "C:/Program Files/Microsoft VS Code/Code.exe"
pnpm --filter @mamep2026/e2e-vscode exec playwright test -c playwright.storage.config.ts -g "vendor host failure|TCP plugin codec"
```

浏览器验收生产 CSP 下的安装、禁用、重载、重新启用和卸载。Electron 同时检查 Renderer
贡献与 Main 状态；TCP 场景使用回环端口。VSCode 使用独立用户目录安装生产扩展，通过
真实 Webview 确认宿主错误、贡献隐藏、单插件重试、禁用后重新启用、重启与卸载；恢复
测试只改变临时依赖文件，不改源码或批准。TCP 场景经实际 RPC、Extension Host 和本机
回环端口收发报文，按固定响应检查数据，并核对表级地址变换后的实际发送地址；禁用后旧
会话不得继续发送。所有测试进程与临时用户目录均由夹具清理。

Web/Electron trace 与状态附件位于各自的 `test-results/`；VSCode JSON 报告位于
`tests/e2e-vscode/test-results/plugin-storage.json`，trace、状态、请求和清理附件位于同级
`plugin-storage/`。`pnpm test:e2e:vscode:storage` 会先构建插件与生产扩展，再运行包括
存储隔离在内的全部该配置用例。

Android 的 `tests/e2e-android/tests/plugin-runtime.spec.ts` 包含 MEMOBUS 授权、启停、重载
和卸载用例。准备已授权真机与 SDK 后，按下方 Android 前置说明执行：

```powershell
pnpm build:plugins
pnpm build:android
pnpm --filter @mamep2026/e2e-android exec playwright test tests/plugin-runtime.spec.ts -g "vendor MEMOBUS"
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
轮询并行、读失败、关闭回读、Type 切换、真实标签页隐藏与恢复，以及响应时延变化。
后台用例独立启动 Edge，再用公开 CDP 接口连接并保留默认后台策略；普通 Playwright
页面的焦点模拟不能证明真实 `visibilityState` 切换。用例排除没有操作系统窗口的预加载
页面，并确认两个标签页属于同一窗口。切换后断言实际隐藏及停止发送，返回
前台后检查请求和响应交替，不使用配置周期作为实测结果。交通记录只保留最近 256 项。
后台静默观测使用连续两段 1.2 秒窗口，不覆盖长期休眠或操作系统挂起。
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
pnpm --filter @mamep2026/e2e-vscode exec playwright test -c playwright.lifecycle.config.ts
```

宿主专项覆盖隐藏后继续通信、关闭释放轮询与 Trace、重开离线以及等待扩展停用完成。
UI 专项通过真实命令面板执行窗口重载，要求 serializer 自动恢复快照且不连接设备；
随后关闭重开，再检查离线状态。使用隔离用户目录，不修改日常 VSCode 配置。
模拟串口在 UI 专项中设置 40 ms 响应延迟；`MAMEP_FAKE_SERIAL_DELAY_MS` 只影响开发
模拟串口，默认仍为 0，关闭端口会取消尚未交付的响应。
JSON 报告与 trace 位于 `tests/e2e-vscode/test-results/lifecycle.json` 和
`tests/e2e-vscode/test-results/lifecycle/`。宿主专项用户目录位于同级 `lifecycle-profile/`。

单测另外检查日志/RPC 订阅解除、迟到响应丢弃、插件运行时停用，以及相同值成功读取
覆盖草稿并阻止已排队的旧提交。插件运行时属于扩展：关闭面板不卸载插件，停用扩展才
释放运行时。成功读取时间取 UI 接收结果时刻，显示到秒；它包含宿主桥延迟，不表示设备
采样时间。失败保留最后成功时间，新会话在首次成功读取前显示未知。

上述测试使用模拟设备，不能替代物理串口、TCP 设备、Electron 窗口后台或 Android
Activity/USB 的实际行为验证；这些剩余验收仍在 `ToDoList.md` 中保留。

## 平台与设备剩余验收专项

表格和 Android 厂商插件的剩余用例见[表格与 Android 厂商插件验收用例](../tests/manual/table-vendor-verification.md)。
表格组合自动化分别覆盖普通行、范围行和位明细；VSCode 场景在实际 Webview 中核验变化的
TCP 数据与多行五字段粘贴。Android MEMOBUS 场景补充取消/批准源码替换、激活失败撤销
贡献、健康版本恢复及导入失败保留旧版本。屏幕阅读器、原生 USB 与实际厂商设备使用文档
中的逐例人工验收；不能用模拟通信或类型检查代替。

Android 插件存储、四端串口参数、后台轮询及 serialport@13 的执行步骤、独立期望值、
证据字段和清理要求统一见[平台与设备专项验收用例](../tests/manual/platform-device-verification.md)。
其中 `AS-*`、`SP-*`、`BP-*`、`NS-*` 分别标识四类用例；`ToDoList.md` 只跟踪当前保留的事项。

新增 Electron/Android `polling-lifecycle.spec.ts` 使用生产宿主和回环 TCP 对端，
分别验证最小化后 Main 继续轮询、Activity 后台暂停与恢复，并保留请求/响应时间线。
Android 插件用例增加源码篡改和批准缺失的恢复检查。类型检查与测试发现可在无设备环境执行：

```powershell
pnpm --filter @mamep2026/e2e-fixtures --filter @mamep2026/e2e-electron --filter @mamep2026/e2e-android typecheck
pnpm --filter @mamep2026/e2e-electron exec playwright test tests/polling-lifecycle.spec.ts --list
pnpm --filter @mamep2026/e2e-android exec playwright test tests/plugin-runtime.spec.ts tests/polling-lifecycle.spec.ts --list
```

真实运行命令见用例文档；`--list` 不构建、不安装、不运行设备用例。
Android 沿用现有专用测试设备的清数据流程，运行前必须保存需保留的工作区和插件。
物理流控、拔插、目标 OS、VSIX 原生 ABI 和长时间轮询使用逐例人工验收，不能用回环结果关闭。

## Android USB 接收聚合专项

当前无可用测试环境，缺少受支持 JDK、完整 Android SDK、已授权 Android 真机及 USB
串口对端，因此暂不执行真机测试验证。此项保持未验证状态，不能写成通过；在测试
环境具备前重新排序或安排任务时，不应提前到可立即执行的验证工作之前。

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

真机验证需已授权 Android 设备与可持续发送已知字节序列的 USB 串口对端。记录设备、
系统、APK 版本、串口参数、发送时长及输入/接收字节数；覆盖短于 10ms 间隔的持续输入、
正常请求响应、主动关闭、物理拔出及重新连接。保留接收顺序、数据缺失/重复、事件延迟、
`adb shell dumpsys meminfo com.mamep2026.app` 的发送前/中/后采样和停止后的回调证据。
采集结束停止对端发送并关闭测试连接；吞吐和内存采样不等于测量 OOM 阈值。

### USB 接收聚合真机脚本

专项入口为 [usb-receive.spec.ts](../tests/e2e-android/tests/usb-receive.spec.ts)，
发送端为 [usb-serial-peer.ts](../tests/e2e-android/helpers/usb-serial-peer.ts)。
用例通过实际 USB 串口和手机 WebView 执行，不注入模拟 Transport。普通 Android E2E
不包含此项，必须单独调用；缺少配置、设备或串口时失败，不跳过。物理拔出和重新插入
仍是独立人工验收项，本脚本不执行该项。

准备已授权调试的测试手机、手机侧 OTG 串口及 PC 侧物理串口。连接两侧 RS485 总线，
或按设备要求连接兼容电平的 UART。手机占用 USB Host 时使用已配对的无线 adb。
保持屏幕解锁；首次 USB 权限弹窗需要人工确认。停止占用 PC 测试端口的从站或终端，
脚本自己提供只读 FC03 应答，不需要另行运行 `pnpm slave`。

本入口复用现有 Android E2E 准备流程：构建并安装 debug APK，启动前清空该应用的
工作区和插件数据。请使用专用测试手机或先导出需要保留的数据；结束时不会恢复应用数据。
PC 端口必须显式指定，不能将默认 com0com 虚拟端口结果当作物理 USB 验收。

```powershell
# COM7 仅为示例；替换为连接到手机串口对端的 PC 物理端口。
$env:MAMEP_ANDROID_USB_PEER_PORT = "COM7"
# 可选：已完成配对时，填入手机当前无线调试地址。
# $env:MAMEP_ANDROID_ADB_TARGET = "192.168.1.20:37001"
pnpm test:e2e:android:usb-receive
```

参数与边界：

| 参数 | 含义 |
| --- | --- |
| `MAMEP_ANDROID_USB_PEER_PORT` | 必填，PC 物理串口；占用时报告失败，不终止占用进程 |
| `MAMEP_ANDROID_USB_DEVICE_NAME` | 手机端枚举得到的 `deviceName`；只有一个端口时可省略，多个端口时必须指定 |
| `MAMEP_ANDROID_USB_DURATION_SECONDS` | 持续发送时长，默认 15 秒，允许 5～120 秒 |
| `MAMEP_ANDROID_USB_MAX_PSS_GROWTH_KIB` | 可选，结束与基线的总 PSS 增量预算，单位 KiB；未设置时只记录内存，不给出内存通过结论 |

串口参数复用 `scripts/modbus-slave/modbus-slave.config.json` 的 `baudRate`，支持
9600、19200、38400、57600、115200。该专项要求配置为 8N1、从站地址 1，两端禁用流控。
脚本不修改配置文件。输入长度按波特率和时长计算，一次提交给 PC 串口驱动，避免用
Windows 定时器逐批发送造成额外间隙；发送数据和接收观察均有容量及等待上限。

执行顺序：

1. 原生桥枚举并打开 USB 端口，在实际 WebView 安装有界字节观察器。此阶段应用 UI
   尚未连接，不发送 Modbus 请求。
2. PC 连续发送固定种子的已知序列。断言发送结束前已有数据投递，并在发送期间采样
   接收进度和内存。完整接收后逐字节比较，检查桥事件块不超过 4096 字节。
3. 再次发送时主动关闭原生连接。允许已提交给 Capacitor 的事件完成，随后检查限定
   观察窗口内不再增加字节和回调；被关闭丢弃的尾部不参与完整性断言。
4. 重新连接并发送不同种子的序列，检查完整性及旧数据混入。若出现差异，需要结合
   原始字节区分驱动残留、设备 FIFO 与旧连接回调，不能仅凭失败直接判定聚合器缺陷。
5. 移除观察器，通过 UI 和统一调度器发起 FC03：读取地址 0，PC 返回独立固定报文
   `01 03 02 12 34 B5 33`，检查界面值为 `1234` 并主动断开。此阶段不写寄存器。
6. 收集结束内存。无论成功或失败，均尝试关闭 PC 串口、原生连接、观察器及应用会话，
   保存清理结果；清理失败使测试失败。

日志由根入口写入 `test-reports/run-<时间戳>/`。Playwright 用例目录
`tests/e2e-android/test-results/` 保存 `usb-receive-evidence.json`、发送和接收二进制文件，
失败时保留 trace。报告包含设备与 APK 信息、串口参数、字节数与 SHA-256、逐事件时间
和块大小、吞吐、PC 观察到的首批投递及排空后完成耗时、内存原始输出和清理结果。
执行下一次专项前应归档该目录，避免 Playwright 清理上次产物。

判定限制：桥事件时间位于聚合之后，不能证明原生 `onNewData` 每次输入间隔都小于
10ms，也不能当作跨设备单向延迟。脚本不增加生产探针，持续无空闲的精确驱动时序
仍需额外测量；原生 Handler 待执行队列和读线程是否彻底释放，也不能仅由
WebView 的静默窗口证明，应结合原生单测和必要的原生诊断。PSS 包含应用、WebView
和测试观察器的固定缓冲；有限时长及可选增量预算不能证明没有泄漏或达到 OOM 阈值。

只检查用例发现与 TypeScript，不连接手机、不构建 APK：

```powershell
pnpm --filter @mamep2026/e2e-android typecheck
pnpm --filter @mamep2026/e2e-android exec playwright test --config playwright.usb-receive.config.ts --list
```

## 环境要点与坑

- 包管理 **pnpm 11**；原生依赖构建白名单在 `pnpm-workspace.yaml` 的 `allowBuilds`。pnpm 会自动往该文件追加占位键，修改时必须检查 YAML 键是否重复。
- 镜像：`.npmrc` 指向 npmmirror；Electron 二进制需 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。
- Electron：入口 `dist-electron/main.js`（根目录，root package.json `main` 指向）；preload 为 `dist-electron/preload.js`（sandbox 下 CJS）；dev 用 `VITE_DEV_SERVER_URL` 加载网页，生产 `loadFile` 指向 `apps/web/dist-electron/index.html`（Electron 模式构建 `base: "./"` + 构建期 CSP meta，渲染器产物独立目录，避免与浏览器构建互相覆盖）。保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。跨边界消息用 HostMessage v2 版本化 Envelope + Zod 校验（`packages/platform-api/src/host-message.ts`），preload 只暴露白名单 `window.mamepHost`（含 dev 探针 `debug:get-state`，打包后禁用）。冒烟验证：`node scripts/smoke-electron.mjs`（Playwright + Electron，生产构建路径）。详见 [Electron 宿主](architecture/host/electron/Electron宿主.md)。
- **Electron 串口枚举（Web Serial）关键约束**：`navigator.serial.requestPort()` **必须在用户手势中调用**（点开下拉框 / 点刷新）；在弹窗打开或 effect 中自动枚举会抛 `SecurityError: Must be handling a user gesture`，导致下拉框为空。**origin 归一化**：主进程 `setPermissionCheckHandler` 收到的 `details.securityOrigin` 在 dev 下带尾斜杠（`http://localhost:5173/`），与 `new URL().origin` 生成的 allowlist（无斜杠）精确匹配会失败，设备被拒后 `requestPort` 会 reject `NotFoundError`；`serial-permissions.ts` 的 `normalizeOrigin` 必须对 http(s) 使用 URL origin 归一化，并原样保留 `file://`，修改权限逻辑时不得绕过。完整获取机制（手势→事件转发→下拉选择→callback 回传）见 [Web Serial 适配](architecture/adapters/platform-web/WebSerial适配.md)。fake `navigator.serial` 的 e2e 无法覆盖真实权限和用户手势路径；串口权限类问题必须通过真机验证。
- **E2E 报错先停、看路径**：Playwright 报 `Process failed to launch` 常吞掉真实原因，先看用户端的原生报错弹窗（含完整路径/模块名）。`tests/e2e-electron/tests/` 下的临时 spec 定位仓库根必须用 `path.resolve(import.meta.dirname, "../../..")`（上跳三级），写 `../..` 会报 `Unable to find Electron app at ...\tests\dist-electron\main.js`。遇到报错先停下、让用户提供报错窗口信息再分析；临时诊断文件用完即删、不进正式 suite/typecheck。
- VSCode 插件：webview 当前为 dev 模式（iframe 指向 dev server，`MAMEP_DEV_URL` 可覆盖）；CSP 必须含 `style-src 'unsafe-inline'` 并设置 html/body/iframe 100% 宽高，否则 iframe 缩成 300×150。
- 浏览器自动化测试：**Playwright 使用系统 Edge**（`channel: "msedge"`），不下载 Chromium。工作流见 [浏览器端自动化测试](architecture/quality/testing/浏览器端自动化.md)。
- **Android 构建必须用 JDK ≤ 24**：Capacitor 8 模板固定 Gradle 8.14.3 + AGP 8.13.0，Java 25 构建报 `Unsupported class file major version 69`（Java 25 需 Gradle ≥9.1，AGP 8.x 只配 Gradle 8.x）。命令行由 `scripts/build-android.mjs` 探测（`JAVA_HOME` → Android Studio JBR（仅 ≤24）→ `%LOCALAPPDATA%\MamepJdk\jdk-21`，均无则给出安装指引）；Android Studio 内需把 Gradle JDK 手动指到 17/21。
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
  - 组件测试（`packages/ui`）用 jsdom，BottomPanel 类组件需包 `<AntApp>`（`App.useApp()`）；`turbo` 跑 typecheck/lint 会进 TUI 备用缓冲区吞输出，用 `$env:TURBO_UI="0"; pnpm typecheck` 流式输出。
- **生产 CSP 与可执行插件**：四端生产产物注入的 CSP 必须**同时**放行 `worker-src 'self' blob:` 与 **`script-src 'self' blob:`**。只放行 `worker-src` 会失败，因为 Worker 内部（以及同进程路径）对 **blob: URL 的动态 `import()`** 由 `script-src` 管控；缺 `blob:` 时报 `Loading the script 'blob:…' violates … "script-src 'self'"`，表现为安装可执行插件时提示 `Failed to load the plugin entry.`（`errors.pluginLoadFailed`）。**dev server 不注入 CSP，e2e-web（dev）无法覆盖该问题**：CSP / 产物类改动必须用生产产物验证（`build:electron` + Electron e2e、`build:vscode` + VSCode e2e）。回归保护：`apps/web/src/csp.test.ts`、`apps/vscode-extension/src/webview/prod-csp.test.ts`。
- **宿主侧插件执行面**：宿主（Electron 主进程 / VSCode 扩展宿主）侧插件**只能**经 `PluginStorePort` 加载（`@mamep2026/platform-node/plugin` 的 `HostPluginRuntime`），**不得**在 `main.ts` / `extension.ts` 里静态 import 插件包；`sync()` 按已启用 same-process 插件的 ID 与批准内容摘要比较，变化时先撤销插件 codec 范围，再重建 dataType/addressTransform 注册表（这两个注册表无注销 API，复用旧表会让卸载/禁用插件的变换继续生效）。同步期间的新保存会触发再次读取最新存储。VSCode 的插件 entrySource 存 `globalState`（单插件约 0.5MB，VSCode 会提示 `large extension state detected`，体积大时应落盘）。
- **构建代码分割（懒加载 + rolldown 自动分包）**：四端渲染器共用 `apps/web/vite.config.ts`。应用与 antd 使用 rolldown 自动分包，仅将完整 `react-dom` 包隔离为独立 chunk，不设置 `maxSize`、不按包内部模块继续切分。历史上 `react` / `antd` / `vendor` 自定义分组曾把 `@ant-design/colors` 基类与子类拆开，导致 Electron 白屏，禁止恢复。纯领域/契约包声明 `sideEffects: false`，antd 组件使用稳定深路径导入；每个 Web 构建都会执行 `scripts/verify-web-bundle-budget.mjs`，要求任一 JS chunk ≤ 400 KiB、首屏 gzip ≤ 450 KiB。UI 侧懒加载使用 `React.lazy` + 每组件独立 `<Suspense>` + `useOpenedOnce` 门控；连接设置在宿主就绪后加载，兼容性/恢复横幅按条件加载。**浏览器 dev 不打包**，分包改动必须验证四端生产产物。jsdom 单测里懒加载组件首次挂载要异步等待。
- **平台宿主懒加载边界**：`App.tsx` 先同步渲染启动骨架，首帧后动态加载共享组合根 `host-assembly.ts` / `platform-context.ts`；`loadPlatformHostFactory` 再按平台动态 `import()` 专属宿主。开发服务器使用 `host-factories/loader.ts` 做运行时平台探测；生产构建把 `./host-factories/loader` 别名到 `loader.browser.ts` / `loader.electron.ts` / `loader.vscode.ts` / `loader.android.ts`，只保留共享 Browser Host 与目标平台工厂，Vite 构建会校验其他工厂或 `@capacitor/*` 不得进入产物。Android 探测只走 `@mamep2026/platform-android/detect-android` 纯子路径，禁止从 Android 包根入口导入探测函数；`@capacitor/core` / `@capacitor/app` **只能**从 `host-factories/android.ts` 经 `/capacitor`、`/capacitor-files`、`/capacitor-app` 子路径可达。装配取消必须用 `AbortSignal`，并在每个 `await` 后检查 `aborted`。启动骨架由 `useAppStore.hostStatus` 驱动，失败时保持「无 Host 可操作」。首屏字节口径为「HTML + 入口 + `modulepreload` + CSS」。

## 测试约定与测试基础设施

- **测试执行时机由用户决定**：不要求每次变更后都跑测试（尤其耗时较长的 e2e / acceptance）；用户未要求时 AI 不得擅自长时间跑测试，也不得谎报已执行。用户要求测试先行时遵循 TDD / ATDD；要求执行某类测试时按 [AGENTS.md](../AGENTS.md) 的测试与验证要求准备用例。
- Android 真机 e2e 为独立命令 `pnpm test:e2e:android`（需真机 + USB 调试 + 解锁屏幕；无设备即失败不静默跳过），**不进 `pnpm test:all`**（依赖硬件，由用户决定执行时机）。`pnpm build:android` 需 JDK ≤24（脚本自动探测）。
- 包内单测用 vitest（每包 `pnpm test`）；调度测试用 Virtual Clock + FakeTransport（packages/test-kit）。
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
