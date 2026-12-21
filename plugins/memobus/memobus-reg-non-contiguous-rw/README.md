# memobus-reg-non-contiguous-rw 插件：安川 MEMOBUS 非连续读写

手动安装的协议扩展插件，为安川 GA500 系列变频器提供 MEMOBUS 功能码 **67H / 010DH**（非连续读）
和 **67H / 010EH**（非连续写），并贡献一个可用的寄存器表类型。

- 插件 ID：`memobus-reg-non-contiguous-rw`
- 显示名：Memobus Register Non-contiguous R/W
- 协议 ID：`memobus-reg-non-contiguous-rw:standard`
- 表类型 ID：`memobus-reg-non-contiguous-rw:holding-register`
- 执行方式：`same-process`（同步注册协议 codec，安装时需显式授权）

## 功能

- `protocols`：注册 `MemobusCodec`，负责 67H/010D、67H/010E 的 PDU 编解码、数量上限和异常码映射。
- `tableTypes`：提供“Memobus寄存器 · 非连续读写”表，地址和数据的读写经插件 codec 进入统一调度器。
- `documentation`：在 Help → Plugin Documentation 中提供寄存器手册摘要。

帧结构、示例帧、错误码和无响应条件的完整摘录见
[docs/安川MEMOBUS公开协议参考.md](docs/安川MEMOBUS公开协议参考.md)。

### 协议要点

| 功能 | 功能码 | 数量上限 | 说明 |
| --- | --- | --- | --- |
| 非连续读 | `67H` + `010DH` | 120 | 一次读取任意不连续的存储寄存器 |
| 非连续写 | `67H` + `010EH` | 60 | 一次写入任意不连续的存储寄存器 |
| 异常响应 | `E7H` | — | 错误码经 `MEMOBUS_EXCEPTION_XX` 呈现 |

- 帧结构、CRC-16/MODBUS 和边界检查全部在插件内实现；宿主只负责 RTU/TCP 封装与统一调度。
- codec 声明 `transport = "modbus"`，同时适用于 RTU 与 TCP：RTU 使用标准 CRC，TCP 由宿主加 MBAP 头。插件本身只处理 PDU。
- 手册向量与标准 CRC-16/MODBUS 一致，测试使用
  [tests/fixtures/rtu-exchanges.json](tests/fixtures/rtu-exchanges.json) 中的固定帧。

## 权限与执行边界

- Manifest 权限：`ui-contribution`。
- `executionRequirements.requiredExecution = "same-process"`：协议 codec 是同步注册面，隔离运行时无法提供。
- 插件不直接打开串口/TCP，不持有 Transport；读写请求经 `PluginCommunicationApi` 进入统一调度器。

## 构建与安装

从仓库根执行：

```powershell
pnpm build:plugins
```

产物：

```text
plugins/memobus/memobus-reg-non-contiguous-rw/release/memobus-reg-non-contiguous-rw.json
```

`release/` 不提交。安装时在 **Settings → Plugins → Install Plugin** 选择该 JSON，并授权同进程执行。

## 测试

### 单元与集成测试

```powershell
pnpm --filter @mamep2026/memobus-reg-non-contiguous-rw test
pnpm --filter @mamep2026/memobus-reg-non-contiguous-rw typecheck
```

测试位于 `src/`，使用真实注册表、`CommunicationSession`、`FakeTransport` 和 `VirtualClock`，覆盖：

- manifest、codec 注册和贡献聚合；
- 手册读/写帧、异常映射、数量上限；
- 安装批准、启停、源码替换、失败隔离、在途/排队请求撤销；
- 已安装插件表的 `RegisterTableService` 路由（RTU 和 TCP）。

### 平台 E2E

用例位于 `tests/e2e/<platform>/`，由各平台 Playwright 配置的
`discoverPluginProjects` 自动发现，project 名为插件目录名。

```powershell
# Web：系统 Edge + mock 传输；会先 pnpm build:plugins
pnpm --filter @mamep2026/memobus-reg-non-contiguous-rw test:e2e:web

# Electron：生产构建 + 独立 userData；会先 build:plugins 和 build:electron
pnpm --filter @mamep2026/memobus-reg-non-contiguous-rw test:e2e:electron

# WinForm 使用独立 WebView2 用户目录，先构建插件和生产版 EXE
pnpm --filter @mamep2026/memobus-reg-non-contiguous-rw test:e2e:winform

# VSCode：真实 VSCode + 生产 Webview；会先 build:plugins 和 build:vscode
$env:MAMEP_VSCODE_EXECUTABLE = "C:/Program Files/Microsoft VS Code/Code.exe"
pnpm --filter @mamep2026/memobus-reg-non-contiguous-rw test:e2e:vscode

# Android：真机 + 已构建 APK；会先 build:plugins
pnpm --filter @mamep2026/memobus-reg-non-contiguous-rw test:e2e:android
```

只列出用例、不启动设备：

```powershell
pnpm --filter @mamep2026/e2e-web exec playwright test --list --project=memobus-reg-non-contiguous-rw
pnpm --filter @mamep2026/e2e-electron exec playwright test --list --project=memobus-reg-non-contiguous-rw
pnpm --filter @mamep2026/e2e-winform exec playwright test --list --project=memobus-reg-non-contiguous-rw
pnpm --filter @mamep2026/e2e-vscode exec playwright test -c playwright.storage.config.ts --list --project=memobus-reg-non-contiguous-rw
pnpm --filter @mamep2026/e2e-android exec playwright test --list --project=memobus-reg-non-contiguous-rw
```

## 覆盖范围说明

- Web 用例覆盖同进程 entry、IndexedDB、刷新恢复、真实报文和表分组。
- Electron 用例覆盖生产 Main/Renderer/preload、`plugins-v0.json` 状态回传与启停/卸载。
- WinForm 用例检查在 WebView2 中安装、停用、启用和卸载插件后表类型入口的变化。
- VSCode 用例覆盖生产 Webview、宿主失败/重试、批准、重启和卸载。
- Android 用例覆盖真机 Blob Worker、授权、停用、重载、源码替换和失败隔离。
- 集成测试和 mock 传输不能替代真实设备；串口、TCP、Android 真机结果需单独记录。
