# CRC Calculator

在 Mamep2026 中离线计算文本、HEX、Base64 和文件的 CRC 校验值。

## 功能

- 22 组 CRC-8、CRC-16、CRC-24、CRC-32、CRC-64 预设及自定义参数。
- Text、HEX、Base64 和二进制文件输入；文件最大 50 MiB，文本最大 1 MiB UTF-8 字节。
- HEX、BIN、Base64 结果及复制，文件计算支持进度和取消。
- 复制结果、输入校验及操作失败由主程序统一提示，可在底部消息栏查看记录。计算进度和结果仍显示在计算器内。
- 侧边栏打开单实例工具标签页，跟随主程序主题和语言。
- 文本与参数随工作区保存，重启后再次打开恢复；文件和结果不保存。

## 安装

需要支持插件 API `0.0` 的 Mamep2026。从仓库根执行：

```powershell
pnpm build:plugins
```

在 Settings → Plugins 中手动安装
`plugins/crc-calculator/release/crc-calculator.json`。确认 UI 贡献和文件读取权限。
插件使用隔离 Worker，不连接设备、不访问网络。

## 快速开始

1. 点击侧边栏的 CRC Calculator。
2. 保留 HEX 和 CRC-16/MODBUS，输入 `31 32 33 34 35 36 37 38 39`。
3. 点击 Calculate，HEX 结果为 `4B37`。
4. 再次点击侧边栏按钮会激活已有标签页，不会创建第二个实例。

## 常用示例

| 输入方式     | 输入                         | 算法            | HEX 结果           |
| ------------ | ---------------------------- | --------------- | ------------------ |
| Text / UTF-8 | `123456789`                  | CRC-16/MODBUS   | `4B37`             |
| HEX          | `31 32 33 34 35 36 37 38 39` | CRC-32/ISO-HDLC | `CBF43926`         |
| Base64       | `MTIzNDU2Nzg5`               | CRC-64/ECMA-182 | `6C40DF5F0B497347` |

选择 File 后点击 Choose file，或拖入文件，再点击 Calculate。计算使用原始文件字节，
不按文本解码；Cancel 停止当前计算。空文件和空文本均可计算。

## 参数

| 参数               | 说明                                                          |
| ------------------ | ------------------------------------------------------------- |
| Input format       | HEX、Text、Base64 或 File                                     |
| Character encoding | UTF-8、ASCII、UTF-16LE/BE、UTF-32LE/BE、Latin-1；仅 Text 有效 |
| Algorithm          | 预设或 Custom；切换到 Custom 保留当前参数                     |
| Width              | 8、16、24、32 或 64 位                                        |
| POLY               | 正常形式的多项式 HEX，省略最高位，不得为零                    |
| INIT / XOROUT      | 初始值及最终异或值，HEX，数值不得超过位宽                     |
| REFIN / REFOUT     | 输入字节位反转及最终寄存器位反转                              |

HEX 输入允许空白，不使用 `0x` 前缀，必须包含完整字节。文本中的空白保留，不自动添加 BOM。
Base64 使用标准字母表和完整填充。输出 HEX/BIN 按位宽补零；输出 Base64 编码大端 CRC
字节。例如 `4B37` 的 Base64 为 `Szc=`，它不是 Modbus RTU 帧尾的低字节优先排列。

## 常见问题

- **为什么结果与另一个工具不同？** 核对位宽、POLY、INIT、XOROUT、REFIN、REFOUT、输入格式及编码。
- **参考页面的 CRC-64-ECMA 对应哪个预设？** 选择 `CRC-64/XZ (reference ECMA)`。
  标准 `CRC-64/ECMA-182` 是另一组参数。
- **重启后为什么没有结果或文件？** 只恢复文本和算法参数，需要重新选择文件并点击 Calculate。
- **复制失败怎么办？** 选中结果手动复制；不会把复制失败显示为成功。
- **在哪里运行测试？** 参阅本文的[测试](#测试)章节，插件所有单元、集成及 E2E 用例均在本目录的 `tests/` 中。

## 架构

### 目的与边界

插件提供离线 CRC 计算。主程序提供工具标签页、隔离容器、主题和受控文件访问。
插件在自己的页面内渲染界面，随宿主切换主题和语言，不访问宿主 DOM、工作区对象、
文件路径或设备通信句柄。

宽屏下，输入卡和参数卡并排，结果卡位于下方。窗口增高时，输入区随之增高，预设参数的行距保持不变。
结果区在宽屏下横排显示 HEX、BIN 和 Base64。中等宽度下，BIN 和 Base64 上下排列在 HEX 右侧。窄屏下三张卡片和各项结果均按顺序纵向排列。
输入卡用胶囊式单选组切换格式，仅在选择 Text 时显示字符编码。参数卡显示算法、
宽度、POLY、INIT、XOROUT、REFIN、REFOUT 及多项式。预设参数只读，选择 Custom 后可编辑。

结果卡突出显示 HEX。下方的色块按 BIN 从左到右排列，每四位对应一位 HEX，
高对比度色块表示 1，淡色块表示 0。HEX、BIN 和 Base64 可分别复制，长值自动换行。

### 目录与职责

- [plugin.ts](src/plugin.ts)：清单、配置事件和计算会话。
- [view.ts](src/view.ts)：分区顺序、字段、按钮动作、条件提示及结果展示。
- [Calculator.tsx](src/Calculator.tsx)、[FormControlView.tsx](src/FormControlView.tsx) 和 [plugin-tool.css](src/plugin-tool.css)：卡片布局、控件和主题样式。
- [i18n.ts](src/i18n.ts)：CRC 插件的双语文案和本地化业务错误类型。
- [crc.ts](src/crc.ts)：增量 CRC 累加器和多项式公式。
- [presets.ts](src/presets.ts)：预设参数及标准名称。
- [input.ts](src/input.ts)：字符编码、HEX 和 Base64 输入转换。

### 计算流程

主程序以 `change` 提交参数，插件返回规范化参数和多项式公式。选择预设后参数只读，选择
Custom 后允许编辑。POLY 采用正常形式并省略最高位，REFIN 和 REFOUT 分别控制输入字节
及最终寄存器的位反转。INIT 在开始时写入累加器，XOROUT 在输出时应用。

点击 Calculate 后，主程序发送 `start`、零个或多个 `chunk`、`finish`。每次计算有独立
`sessionId`；新 `start` 替换旧累加器，`cancel` 只清除同一会话。已取消或被替换会话的
数据和完成事件返回错误。

文件每块最多 32 KiB，累计最多 50 MiB，直接更新 CRC。文本以 UTF-8 分块传递，累计最多
1 MiB，再按所选输入格式和字符编码转换为待计算字节。分块边界不改变输入内容。空输入
直接对初始寄存器执行输出处理。

8 至 32 位使用 Uint32 查找表和无符号位运算，64 位使用 BigInt。返回结果转为字符串，不把 BigInt 发送到 JSON
消息桥。HEX 和 BIN 按位宽补零；Base64 编码固定宽度的大端 CRC 字节。

### 预设命名

采用明确的标准名称并保留参考页别名。参考页 CRC-64-ECMA 的全一初值、全一 XOROUT 和
反射参数归于 CRC-64/XZ；标准 CRC-64/ECMA-182 单独提供。XMODEM2 保留参考页明确的
`POLY=8408` 参数，不将其悄悄替换为 XMODEM 或 KERMIT。

### 状态与失败

表单状态保存在主程序现有 `pluginStates[].settings["tool:calculator"]`，包含版本、文本
和参数。重启不会自动计算；文件和输出不写入存储。改变输入或参数会使旧结果失效。

格式错误、参数越界及累计输入超限返回错误；计算中的错误清除累加器。禁用、卸载或
运行时故障撤销工具访问，主程序丢弃旧实例结果。取消文件选择不替换已有选择。

## 开发与构建

在仓库根安装工作区依赖后执行 `pnpm build:plugins`，安装
`plugins/crc-calculator/release/crc-calculator.json`。包使用现有版本化 JSON 格式及
源码 SHA-256，不修改主程序启动代码来自动安装插件。

插件通过 `pages` 贡献独立标签页。[页面入口](src/page.tsx) 挂载 React 界面，表单布局、结果和复制交互由插件实现。
[专用 Worker](src/runtime.ts) 处理计算。文件、剪贴板、主题和偏好经页面 SDK 访问。

## 测试

### 测试归属

- `src/`：CRC 标准向量、独立位除法参考、编码及输入校验。
- `tests/integration/`：真实控制器、注册表、生命周期、隔离 Worker 与实际入口打包。
- `tests/e2e/{web,electron,vscode,android,winform}/` 包含五个平台的界面流程。
- 插件专属辅助代码位于 `tests/e2e/helpers.ts`；平台通用启动夹具通过公开包导出复用。

主程序的通用页面容器、文件边界、消息及生命周期测试放在 `plugins` 外对应包中。
Vitest 只收集 unit/integration，Playwright 只收集 e2e，避免重复执行。

本插件 `vitest.config.ts` 只收集 `src/**` 和 `tests/integration/**`。
五端 Playwright project 名均为 `crc-calculator`，`discoverPluginProjects` 按
`plugins/<目录>/tests/e2e/<平台>` 发现。通用桌面启动夹具位于
`tests/e2e-fixtures/src/desktop-app.ts`，通过 `@mamep2026/e2e-fixtures` 公开导出复用。

主程序的页面 Schema、权限、消息、二进制文件和标签页测试保留在
`packages/plugin/plugin-api`、`packages/platform/platform-web`、`packages/presentation/ui`，不包含 CRC 业务断言。
`scripts/lib/test-plan-audit.test.mjs` 检查插件包入口、集成文件和编排归属。

### 收集与编排

插件业务 E2E 的 Playwright project 名与插件目录名一致，由对应平台独立 project 指定
`testDir`，不由 Vitest 重复收集。真实端口与设备测试继续使用原平台入口，不属于
`test:plugins`。

## 检查命令

在仓库根执行：

```powershell
pnpm --filter @mamep2026/crc-calculator test
pnpm --filter @mamep2026/crc-calculator typecheck
pnpm --filter @mamep2026/crc-calculator lint
pnpm --filter @mamep2026/crc-calculator test:e2e:web
pnpm --filter @mamep2026/crc-calculator test:e2e:electron
pnpm --filter @mamep2026/crc-calculator test:e2e:winform
pnpm --filter @mamep2026/crc-calculator test:e2e:vscode
pnpm --filter @mamep2026/crc-calculator test:e2e:android
```

Web 使用系统 Edge。若本机代理影响 localhost 检测，设置
`$env:NO_PROXY = 'localhost,127.0.0.1,::1'`。定向 Web 测试可通过
`$env:MAMEP_E2E_PORT = '5198'` 使用空闲端口；不要停止他人的开发进程。

Electron 使用生产构建和临时用户目录。VSCode 使用生产 Webview，默认可执行文件为
`C:/Program Files/Microsoft VS Code/Code.exe`，可用 `MAMEP_VSCODE_EXECUTABLE` 覆盖。
WinForm 通过 WebView2 安装插件，检查计算结果以及关闭并重启 EXE 后的输入恢复。
Android 需要已授权真机，沿用平台 APK 构建和 CDP 流程，不包含在默认全量三端编排中。

## 调试与验证限制

优先查看字段错误、插件管理页加载错误及保留的 Playwright trace。不要记录输入文本或
文件内容到应用日志。单测不证明 Webview CSP、系统文件选择器或真机行为可用。

Web 文件测试通过 FileChooser 投递原始字节；Electron 安装测试替换系统对话框返回值。
VSCode 将未批准包写入真实插件存储，再通过界面审查权限；这不代表自动化操作过系统文件
对话框。Android 通过真实 Webview 的文件输入投递安装包，系统选择器的人工操作需另行验证。

运行结果见本文[验证记录](#验证记录)，不写入架构说明。

## 验证记录

日期：2026-12-04。平台：Windows / PowerShell。

### 定向检查

| 范围                   | 命令或用例                                                                       | 结果       |
| ---------------------- | -------------------------------------------------------------------------------- | ---------- |
| 插件单元与集成         | `pnpm --filter @mamep2026/crc-calculator test`                                   | 53 项通过  |
| 通用插件 API           | `pnpm --filter @mamep2026/plugin-api test`                                       | 135 项通过 |
| 浏览器文件与隔离运行时 | platform-web 的 `binary-file.test.ts`、`plugin-remote-runtime.test.ts`           | 13 项通过  |
| Node 加载与隔离运行时  | platform-node 的 `plugin-local-runtime.test.ts`、`plugin-remote-runtime.test.ts` | 14 项通过  |
| 主程序安装授权与装配   | apps/web 的 `plugin-authorization.test.ts`、`host-assembly.test.ts`              | 50 项通过  |
| 通用工具界面与状态     | ui 的 `PluginTool.test.tsx`、`tool-windows.test.ts`                              | 3 项通过   |
| 主程序快捷键           | ui 的 `useGlobalShortcuts.test.tsx`                                              | 7 项通过   |
| 测试收集归属           | `node --test scripts/lib/test-plan-audit.test.mjs`                               | 6 项通过   |

改动涉及的 12 个工作区包已执行 TypeScript 检查；新增和修改的代码已执行 ESLint。
插件 JSON 产物由 `pnpm build:plugins` 生成。Web、Electron、VSCode 均使用生产构建，
未使用开发服务器结果替代生产资源和 Worker 加载验证。

### 界面验证

- Web：安装、单实例标签页、计算、错误输入、自动保存后刷新恢复、卸载回收；二进制文件及取消；
  自定义参数、深浅主题、390 像素窄窗口、折叠侧栏。截图由 Playwright 保存在测试输出目录。
- Electron：临时用户目录中的实际插件安装、隔离计算及完整进程重启恢复。
- VSCode：生产 Extension Host 与 Webview 审查未批准插件、隔离计算、宿主工作区保存及重启恢复。

### 验证边界

算法预期值来自公开 check 向量、独立位除法及 Python `zlib.crc32`，不是从待测结果生成。
50 MiB 上限通过分块控制器验证；浏览器二进制用例验证真实 FileChooser 数据，取消用例使用 4 MiB 文件。
界面单测的完整 Ant Design 应用在 jsdom 中渲染较慢，因此该用例使用独立 60 秒上限，未降低断言要求。

Android 用例已放在 `tests/e2e/android/`，本次未执行真机测试。
Electron 安装测试替换系统文件对话框返回值；VSCode 经真实宿主存储放入未批准包后由界面授权。
这些结果不代表自动化操作过系统文件选择器，也不代表四端原生文件对话框均已人工验证。
未运行全仓 `test:all`、真实设备通信或 Android 真机套件；CRC 计算不依赖设备通信。

### 页面视觉调整复核（2026-12-04）

本轮将输入、参数和结果分区，突出 HEX 读数，增加复制反馈，并沿用主程序主题。

- `pnpm --filter @mamep2026/e2e-web exec playwright test --project=crc-calculator --workers=1`：3 项通过，使用生产构建和系统 Edge。
  新增检查覆盖宽屏分栏、主要结果字号、剪贴板内容和复制反馈、窄屏纵向排列，以及恢复输入后的再次计算。
  最后调整深色主题的 HEX 文字对比度后，以 `--grep 'custom parameters'` 复跑视觉用例，1 项通过；已检查浅色、深色和窄屏截图。
- `pnpm --filter @mamep2026/ui exec vitest run src/components/PluginTool.test.tsx`：1 项通过，覆盖通用工具入口、计算、状态恢复和禁用回收。
- UI 与 CRC 插件的 TypeScript 检查通过；修改的 TypeScript 文件通过 ESLint。
- 主程序在桌面与手机布局之间切换时会重新挂载工具。测试确认文本和参数恢复后可重新计算；文件和结果仍不持久化。

本轮只修改通用工具页面的布局和显示，不改变插件 API 与 CRC 算法。
Electron、VSCode 和 Android 未在本轮重复执行；上文桌面端结果来自本次视觉调整之前的功能实现验证。

## 开发与实现

功能参考 [CRC 在线计算](https://www.lddgo.net/encrypt/crc)，算法命名参考
[CRC RevEng 参数目录](https://reveng.sourceforge.io/crc-catalogue/all.htm)。插件计算不调用这些网站。
