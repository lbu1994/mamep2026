# AGENTS.md — Mamep2026 AI 代理工作规范

项目说明见 [README](README.md)，架构导航见
[系统设计总览](docs/architecture/总览.md)，开发命令和环境排障见
[开发指南](docs/DEVELOPMENT_GUIDE.md)，产品范围见 [PRD](docs/ref/PRD.md)。

## 1. 项目定位

Mamep2026 是面向嵌入式开发、协议调试和设备测试的跨平台 Modbus 工具。它用于
研发与测试，不承担工业生产控制、功能安全、SCADA 或无人值守监控职责。

五个运行平台：

| 平台     | Modbus RTU | Modbus TCP | 主要说明                                       |
| -------- | ---------- | ---------- | ---------------------------------------------- |
| 浏览器   | 支持       | 不支持     | Web Serial + IndexedDB；不得实现浏览器直连 TCP |
| Electron | 支持       | 支持       | Renderer RTU；TCP、文件持久化和宿主插件在 Main |
| VSCode   | 支持       | 支持       | RTU、TCP、持久化和宿主插件在 Extension Host    |
| Android  | 支持       | 支持       | Capacitor WebView；原生层只提供受控传输能力    |
| WinForm  | 支持       | 支持       | WebView2 页面；RTU 走页面 Web Serial，宿主只提供 TCP 字节桥与保持唤醒 |

共享界面、领域模型、协议、调度和工作区语义位于 monorepo。厂商私有协议、数据格式、
地址变换和专用表类型通过插件贡献点扩展，不写入通用核心。

Windows 下优先用 PowerShell 7（`pwsh`）和 UTF-8。按实际终端选择兼容语法。

## 2. 指令与事实来源

按当前用户指令、已确认的决策与验收条件、本文件、架构文档与 PRD、原版资料与研究记录、
现有实现与测试的顺序处理冲突。说明影响结果的差异。历史记忆可用于定位，不能代替当前授权，
也不能仅凭旧资料、截图或工具名称推断协议规则。命令以根及相关包的 `package.json` 为准。

## 3. 执行与确认

- 用户只要求解释、审查或方案时保持只读。修改前查看工作区状态，保留已有改动。
- 目标明确且已授权时，自行选择满足验收条件的最小改动。跨模块、跨平台或高风险变更
  先简述影响和验证计划。已有明确决定的事项无需重复确认。
- 只有以下事项仍需用户决定时才暂停相关操作，说明具体分歧、影响和建议。其余工作继续。
  - 目标、验收条件或可靠依据存在实质冲突，不同选择会改变交付结果。
  - 需要超出授权范围，或改变尚未获准的协议语义、持久化格式、插件 API、平台能力或安全边界。
  - 涉及数据迁移、删除、兼容性承诺或不可逆操作，且尚未明确处置方式或授权。

## 4. 按任务定位资料

按改动范围查阅相关实现、类型、测试和模块文档。按需使用下列索引。

- **总体结构、分层和依赖**：
  [系统设计总览](docs/architecture/总览.md)、
  [Domain 总则](docs/architecture/domain/总则.md)、
  [Application 总则](docs/architecture/application/用例编排.md)、
  [Ports 总则](docs/architecture/ports/总则.md)。
- **Modbus、RTU/TCP、分帧和功能码**：
  [协议设计](docs/architecture/domain/protocol-modbus/协议设计.md)、
  [传输契约](docs/architecture/ports/transport/传输契约.md)。
- **请求队列、超时、重试、轮询和读写**：
  [调度与轮询](docs/architecture/application/communication/调度与轮询.md)、
  [会话与连接](docs/architecture/application/communication/会话与连接.md)、
  [读写流程](docs/architecture/application/communication/读写流程.md)。
- **平台能力、宿主和安全边界**：
  [能力矩阵](docs/architecture/ports/platform-api/能力矩阵.md)、
  [平台契约](docs/architecture/ports/platform-api/平台契约.md)、
  [Host 总则](docs/architecture/host/总则.md)、
  [安全边界](docs/architecture/host/security/安全边界.md)。
- **界面、状态和主题**：
  [Presentation 总则](docs/architecture/presentation/总则.md)、
  [共享界面](docs/architecture/presentation/ui/共享界面.md)、
  [状态管理](docs/architecture/presentation/state/状态管理.md)。
- **工作区、导入导出和迁移**：
  [工作区](docs/architecture/application/workspace/工作区.md)、
  [导入导出](docs/architecture/application/workspace/导入导出.md)、
  [仓储契约](docs/architecture/ports/workspace/仓储契约.md)、
  [持久化兼容与迁移门槛](docs/architecture/quality/compatibility/兼容性.md#13-持久化兼容与迁移门槛)。
- **插件**：
  [插件契约](docs/architecture/ports/plugin-api/插件契约.md)、
  [安全边界](docs/architecture/host/security/安全边界.md)。
- **测试、构建和发布**：
  [开发指南](docs/DEVELOPMENT_GUIDE.md)、
  [测试架构](docs/architecture/quality/testing/测试架构.md)、
  [构建与发布](docs/architecture/quality/build/构建与发布.md)。

常用代码归属：

- `apps/web/`：浏览器应用、Electron Renderer，以及 VSCode、Android 和 WinForm 共用的 UI 构建源。
- `apps/electron/`：Electron Main、preload、TCP 会话和桌面持久化。
- `apps/vscode-extension/`：VSCode Extension Host 与 Webview 桥。
- `apps/android/`：Capacitor 容器和 Android 原生工程。
- `apps/winform/`、`tests/winform/`：WebView2 宿主及其测试。
- `packages/` 按职责分为 `domain/`、`application/`、`platform/`、`plugin/`、`presentation/` 和 `testing/`。每个包保留自己的公开入口。
- 单元测试与源码相邻，集成测试放入包内 `tests/integration/`，插件 E2E 放入插件自己的 `tests/e2e/`。
- `plugins/`：独立安装的示例与厂商扩展。
- `tests/`：验收测试和四端 E2E 测试。
- `scripts/` 按开发、构建、打包、测试、质量检查和共享脚本分组。
- `tools/` 存放独立工具，`tooling/` 存放共享编译和架构检查配置，`assets/icons/` 存放共享图标。
- `config/`：真实设备联调参数，不是用户连接配置入口。

跨包引用只能使用对方公开导出，不得通过相对路径穿透到另一个包的内部 `src/`。

## 5. 强制工程约束

### 产品与协议

- 不擅自增加功能、表类型、功能码或未确认的兼容行为。
- 通用保持寄存器路径以 FC03 读取、FC10（0x10）写入；其他表类型使用各自已确认的核心
  codec，插件协议通过稳定贡献点提供。
- 厂商私有帧、CRC/校验规则、地址变换和专用数据类型只进入插件，不得硬编码到通用核心。
- 浏览器端不得直接实现 Modbus TCP；`browserCapabilities.modbusTcp` 必须保持如实声明。
- 所有设备请求必须进入统一调度器；插件、轮询、批量读取和手动操作不得各自直写 Transport。
- 同一连接不得并发发送请求。断开后不得继续提交新请求，取消后不得启动遗留在途的工作。
- 迟到响应、旧 Generation 响应或已删除行的响应不得污染当前表格和日志关联。
- 读取失败不得清空现有 Data；写入失败不得伪装成功；失败后不得自动覆盖用户输入。
- 轮询不得产生写请求，工作区恢复和插件启用不得自动连接或写入设备。

### 分层与平台边界

- UI 不得直接访问串口、TCP、文件系统、Node.js 或原生平台 API。
- 平台副作用集中在 Adapter 或 Host；领域规则不得依赖 React、Electron、VSCode、
  Capacitor 或浏览器全局对象。
- Electron 保持 Main/Preload/Renderer 隔离，不向 Renderer 暴露通用 Node.js 能力。
- VSCode 资源必须经 `asWebviewUri()` 授权，生产 Webview 不得依赖 dev server。
- Android 原生桥调用只能出现在 `packages/platform/platform-android`、`apps/android` 及 Web 端
  对应平台宿主装配边界；不得把会话、调度、CRC 或 Modbus 语义下沉到原生层。
- 不得为了 Android 翻动浏览器能力位，或让 Android 复用浏览器的 Web Serial 兼容语义。
- 平台能力必须真实声明；不能靠捕获“API 不存在”来探测能力。

### 跨边界数据与持久化

- 跨进程、跨 Webview 和跨平台消息必须使用版本化 Schema 并运行时校验。
- 外部文件、用户输入、插件 Manifest 和工作区数据进入领域层前必须校验。
- 持久化数据必须包含版本号，并在加载时通过当前 Schema 校验；导入失败不得覆盖现有工作区。
- 持久化兼容以主程序版本为门槛，主程序版本指仓库根 `package.json` 的 `version`，详见
  [持久化兼容与迁移门槛](docs/architecture/quality/compatibility/兼容性.md#13-持久化兼容与迁移门槛)：
  - 主程序正式发布 `1.0.0` 前，工作区、插件存储和插件安装包的 `schemaVersion` 均固定为数字 `0`，包内 `manifest.apiVersion` 固定为字符串 `"0.0"`。插件自身发布版本、宿主消息协议和恢复原文归档格式独立编号。
    低于 `1.0.0` 时清除应用自存的历史工作区（v1–v11）及插件资产（v1–v7）；自 `1.0.0` 起保留其原文。外部导入文件和已有原文归档始终保留。禁止新增兼容读取、旧字段别名、旧格式转换和迁移。
  - 主程序版本 1.0.0 起，破坏已有持久化格式、插件 ID、协议 ID、表类型 ID 或工作区字段时，
    必须提供兼容或迁移方案。

### 页面设计

- 新建或重新设计页面时，使用 [Apple Design Skill](.agents/skills/apple-design/SKILL.md)
  进行设计与审查，采用胶囊 + 卡片式 UI。沿用已有主题色系统，用胶囊突出操作和关键标识，
  用卡片组织相关内容。检查浅色、深色、窄屏、放大字号和键盘焦点。
- 除非有明确的特殊设计要求，插件页面不得显示任何连接状态。连接状态由宿主全局界面
  统一呈现，插件内不重复显示连接指示灯、已连接或未连接文案、当前连接的传输方式或站号。
  插件仍须根据连接状态控制操作，并可在操作失败时提供针对性的错误提示。

### 插件与安全

- 寄存器表沿用共享表格视图。独立标签页、底部面板和设置页通过 `pages`、`panels` 和 `settingsPages` 贡献。插件负责内容区的全部布局、组件、交互、样式、业务规则及国际化。宿主管理入口、隔离容器、生命周期、权限和受控平台能力。
- 不得在宿主中按插件 ID 写特例、导入插件实现、维护插件业务控件或专属翻译。扩展公共能力时同步更新可校验契约、文档和测试。页面及其 Worker 随插件分发，只在用户打开页面后运行。禁止从页面直接访问共享 UI、通信会话或平台接口。
- 所有插件由用户手动安装；不得新增随应用自动安装的内置插件或联网自动下载路径。
- 可执行插件默认运行在隔离 Worker/线程。同进程执行必须在安装确认框中由用户显式授权。
- 宿主侧插件只能经 `PluginStorePort`/宿主插件运行时加载；不得在 `main.ts`、
  `extension.ts` 或 UI 中静态 import 插件包来绕过安装、禁用和卸载语义。
- 插件不得直接取得 Transport、串口句柄、共享 UI Store 或通信会话对象。
- 插件集合变化、禁用、卸载或入口源码变化后，其 codec、数据类型、地址变换和 UI 贡献
  必须及时失效，不得残留。
- 不得绕过 CSP、权限白名单、工作区信任、日志隐私和用户主动操作边界。
- 不把设备报文、寄存器表、工作区或插件私有数据自动上传到外部服务。

### TypeScript、依赖与代码质量

- TypeScript 保持 `strict`；不得通过关闭严格检查、放宽 tsconfig 或大面积禁用 ESLint
  让变更通过。
- 不得用无意义的 `any`、类型断言或非空断言掩盖未处理状态。
- 捕获异常按 `unknown` 处理，在边界收窄；不得吞异常或用成功值代替失败。
- 使用 Virtual Clock、Fake Transport 和可注入依赖测试时序，不用固定 `sleep` 修复竞态。
- 不实现无限重试、无限缓存、无上限队列或无法取消的长任务。
- 不修改第三方库未公开的内部属性或方法；先查官方文档，确需 patch 时保持最小、可追踪、
  可复现。
- 不擅自更换核心技术栈。新增依赖前核对许可证、维护状态、TypeScript 支持、目标运行时
  和现有替代方案。
- 不把临时调试日志、探针、生成物、密钥或签名材料留在提交中。

## 6. 测试与验证

测试时机遵循用户要求。只有用户明确要求时才启动全量回归、真实设备测试或多端 E2E。
其他验证按改动风险选择。

- 开发指南、注释和纯文案：检查链接、路径、命令和术语一致性。
- TypeScript 改动需做类型检查，优先检查受影响的包并运行相关单测。全仓检查使用
  `pnpm typecheck` 和 `pnpm lint`。
- 协议、调度、持久化、插件和跨端契约：覆盖成功、失败、取消、超时和迟到响应等关键分支。
  涉及持久化破坏时，1.0.0 之前覆盖“不受支持的旧数据被拒绝”以及按主程序版本处置旧数据的结果的分支，1.0.0 起
  覆盖兼容或迁移分支。
- UI、构建、CSP、资源路径和打包行为：开发服务器全绿不能替代生产产物验证。
- 串口、TCP、Android 和真实设备行为：模拟测试不能替代相应真机或虚拟端口验证。

- 测试命令见[开发指南](docs/DEVELOPMENT_GUIDE.md#常用命令)。`pnpm test:all` 自行编排服务和从站，
  执行前检查进程冲突。它包含 WinForm 宿主单测与 WebView2 集成测试（需要可交互 Windows 桌面、.NET SDK 8 和 WebView2 Runtime）
  以及私有插件测试，仅不含需要已授权真机的 `pnpm test:e2e:android`。
- Playwright 使用系统 Edge，不额外下载 Chromium。
- Turborepo 输出被 TUI 吞掉时，可先执行 `$env:TURBO_UI = "0"`。
- 不得通过删除、跳过、弱化测试，或修改断言来制造通过结果。

### 目录与依赖检查

- 移动文件时同步更新脚本、包导出、动态入口、测试配置和文档。执行 `pnpm check:structure`，该检查也由 `pnpm lint` 调用。
- 用 `pnpm report:structure` 查看文件密度和依赖图。同一目录直接包含超过 25 个 JS/TS 文件时，按功能评估分组。
- 只允许在原有问题随文件移动时更新其路径。消除问题后移除对应基线条目，禁止自动扩大基线。
- [有效行数](docs/DEVELOPMENT_GUIDE.md#文件与函数行数) 不计空行和纯注释。源码、脚本和 CSS 每个文件最多 500 行，测试文件最多 800 行。
- 普通函数最多 100 行，JSX、TSX 和 Hook 函数最多 150 行。测试函数超过 150 行只提示。
  其余超限函数不得新增或增长。缩短或拆分后同步收紧 `tooling/architecture/size-baseline.json`。

### 性能回归的预防与排查

**开发前先判断新功能何时需要。** 改启动入口、共享 UI、插件装配、工作区恢复或寄存器表时，沿实际入口检查两件事：用户还没打开功能时，会下载或执行哪些代码？一次编辑或滚动，会让多少行、单元格重新计算或渲染？

- 弹窗、抽屉和专用编辑器只在需要时加载重依赖。检查静态导入、公共导出和模块顶层初始化；隐藏组件仍可能下载代码、构造菜单或订阅状态。
- 启动提示沿用已恢复的主题和语言。品牌、侧栏和表格布局由正式界面按实际状态首次显示，避免先画一套随后被替换的界面。分阶段挂载时，每个阶段应有明确用途。
- 表格改动按 1000 行考虑开销。优先让变化只更新受影响的行或单元格，保留虚拟滚动。需要延迟挂载控件时，首帧给出最终行高、列宽和可见数据，并验证首次编辑仍然可用。

**性能测试失败时按以下顺序处理。**

1. **找到失败项。** 从本次运行日志和 `test-reports/run-<时间戳>/web-performance-baseline.json` 读取失败用例、平台、指标、实测值和预算。若构建失败、浏览器启动失败或断言提前退出，先处理日志中的错误。预算以[生产性能预算](tests/e2e-web/production-perf/budgets.ts)为准。
2. **建立可比的基线。** 用相同的生产构建方式、系统 Edge、缓存条件和工作区数据比较改前与改后。计时时避免并行运行其他重负载测试。Lighthouse 桌面和移动模拟分别看三次样本及中位数；若未复现，记录实际结果和距预算的余量，保留原失败样本。
3. **按指标找原因，每次验证一个假设。** 首次内容出现慢或请求数、传输量增加时，对照产物 `apps/web/dist/index.html` 的 `modulepreload` 和实际网络请求，追到引入依赖的代码。主线程阻塞或编辑、滚动变慢时，用长任务记录或 Edge Performance 找到耗时调用，检查批量计算、同步布局读取和重复渲染。布局偏移或肉眼可见的闪换，用慢速加载观察占位、正式外壳和表格的前后帧；即使布局偏移（CLS）合格，也要检查图标、文字和主题是否被替换。
4. **在原预算下验收。** 先定向复测失败场景；验收生产性能修复时，运行根命令 `pnpm test:perf:production`，核对完整报告，同时验证受影响的真实操作。例如延后弹窗加载要测首次打开，改启动提示要测慢速加载和已保存布局的刷新。保留原预算、采样次数和就绪条件，报告改前与改后的数值、功能验证结果及报告路径。定向运行方式见[开发指南](docs/DEVELOPMENT_GUIDE.md)。

## 7. 变更纪律

- 不执行 `git reset --hard`、`git checkout --`、清理整个工作区等可能丢失用户工作的操作。
- 不因个人风格进行全仓格式化、批量重命名或大规模重构；格式化只作用于本次必要文件。
- 修改公共接口时同步检查调用方、类型导出、测试和文档；只有真实调用方需要时才扩散修改。
- 不提交、发布、推送或发送外部消息，除非用户明确要求。
- 当用户明确要求提交时，每次创建 Commit 前都必须先在仓库根 `package.json` 中升级
  `version`，并将版本号变更纳入同一个 Commit。版本必须按 SemVer 递增：不兼容变更升
  major，向后兼容的功能新增升 minor，其余修复、文档、配置等变更升 patch；不得复用
  或降低已有版本号。
- 提交信息用简洁标题概括实际变更，正文分别写明 `背景`（问题及影响）、`理由`（方案及取舍）
  和 `目的`（预期结果及验收意图），与实际 diff 和版本升级一致。
- 文档只记录会长期影响实现和验收的决策，不为每个微小改动创建流水账。
- 本项目下所有 Markdown（`.md`）文档均使用中文，包括新增和修改的文档内容。
  代码标识符、命令、路径、产品名称和界面原文保留原样。本文档语言要求优先于通用的
  英文文档约定。

## 8. 完成标准

对照请求核查实际差异，确保代码、类型、测试和文档一致，修复改动范围内的失效引用，
清理本次临时文件。先说明结果，再列出关键文件、实际执行的验证与结果、未验证项及其原因和剩余风险。
