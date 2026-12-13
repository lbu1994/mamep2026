# custom-function-code：自定义 FC65/FC66 示例插件

用于演示可执行插件如何贡献自定义 Modbus PDU 功能码和插件数据类型。插件只提交 PDU，
RTU 的 CRC 与 TCP 的 MBAP 头由宿主统一封装。

> 本插件是研发与测试示例，不是生产协议实现。示例功能码 `0x65` / `0x66` 与真实设备
> 是否兼容，需要按设备手册另行确认。

## 标识

| 项目 | 值 |
| --- | --- |
| 包名 | `@mamep2026/custom-function-code` |
| 插件 ID | `custom-function-code` |
| 协议 ID | `custom-function-code` |
| 表类型 | `custom-function-code:holding-register`（复用核心 `holding-register`） |
| 插件数据类型 | `custom-function-code:scaled`（单寄存器，显示值 = 原始值 ÷ 10） |
| 执行方式 | `same-process`（用户安装时显式授权） |
| 权限 | `communication`、`device-write`、`ui-contribution` |
| 平台 | Web、Node（Electron / VSCode 宿主） |

## 贡献点

- `protocolExtension`：声明 `framing: "modbus-pdu"` 的协议 `custom-function-code`。
- `tableType`：把 `holding-register` 映射到该协议，侧边栏出现独立分组。
- `toolbarAction` / `command`：声明 `custom-function.zero` 示例动作；没有 handler，
  由宿主渲染为置灰占位，不在插件内绘制按钮。
- `dataType`：注册 `custom-function-code:scaled` 类型及其 parse/format 函数。

插件本身不访问 DOM、共享 Store、Transport 或宿主 UI。`activate(ctx)` 只通过
`ctx.registries.protocol.registerPdu(...)` 和 `ctx.registries.dataType.register(...)`
注册同步纯函数；界面由宿主按 manifest 声明渲染。

## 报文语义

插件只处理 PDU，不包含从站地址、CRC 或 MBAP 头。

### 0x65 读请求

```text
65 | startAddress(2) | quantity(2)
```

- `quantity` 为 1–64。
- 正常响应：`65 | byteCount(1) | data(2 × quantity)`。
- 异常响应：`E5 | exceptionCode`。

### 0x66 写请求

```text
66 | startAddress(2) | quantity(2) | byteCount(1) | data(2 × quantity)
```

- `quantity` 为 1–64，`byteCount = quantity × 2`。
- 正常响应回显 `66 | startAddress(2) | quantity(2)`。
- 异常响应：`E6 | exceptionCode`。

响应长度规则与解码实现在 [src/codec.ts](src/codec.ts)；宿主负责把 PDU 封装成 RTU 或 TCP 帧。

## 缩放数据类型

`custom-function-code:scaled` 使用 1 个寄存器：

- 输入 `12.5` → 原始值 `125`。
- 原始值 `125` → 显示 `12.5`。
- 只接受 `数字[.一位小数]`，值域 0–65535；非法输入返回结构化校验错误。

处理函数位于 [src/plugin.ts](src/plugin.ts) 的 `CUSTOM_PLUGIN_DATA_TYPE_HANDLERS`。

## 文件结构

| 文件 | 用途 |
| --- | --- |
| `src/plugin.ts` | 单文件 entry：导出 `manifest` 与 `activate(ctx)`，注册 codec / dataType，声明所有贡献 |
| `src/codec.ts` | `CustomFunctionCodec`：FC65/FC66 请求编码、响应长度与解码 |
| `src/index.ts` | 包出口 |
| `src/codec.test.ts` | 编解码、异常、函数码不匹配、长度与数量边界 |
| `src/plugin.test.ts` | manifest、installed + same-process 装配、贡献声明 |
| `src/lifecycle-integration.test.ts` | 安装批准、启停、快照、宿主重建、卸载持久化 |
| `src/session-integration.test.ts` | 经统一会话验证 FC65/FC66、缩放类型、超时、异常、取消、停用/卸载及迟到响应 |
| `tests/fixtures/holding-functions.json` | 模拟从站使用的功能码与预期报文 |
| `tests/e2e/web/custom-function-code.spec.ts` | 浏览器端真实构建产物安装、侧边栏分组、建表、类型选择、刷新与卸载 |
| `tests/e2e/electron-real/real-serial.spec.ts` | Electron 真串口（COM4）安装插件、FC65 读 / FC66 写与通信日志帧 |
| `tests/e2e/android/plugin-contribution.spec.ts` | Android 真机 same-process 安装、reload 后表分组出现、卸载回收 |

## 构建与安装

```powershell
pnpm build:plugins
```

产物：`plugins/custom-function-code/release/custom-function-code.json`。

在 Settings → Plugins → Install Plugin 中选择该 JSON，并在确认框中授权
“Authorize same-process execution and install”。插件不随应用自动安装。

## 测试

```powershell
# 插件目录内的 Vitest 单元与集成测试
pnpm --filter @mamep2026/custom-function-code test

# 浏览器 E2E（真实构建产物 + 系统 Edge）
pnpm --filter @mamep2026/custom-function-code test:e2e:web

# Electron 真串口（需要 com0com COM4 ↔ COM5 与从站脚本）
pnpm --filter @mamep2026/custom-function-code test:e2e:electron-real

# Android 真机（需要 USB 调试设备与已安装 APK）
pnpm --filter @mamep2026/custom-function-code test:e2e:android
```

- Vitest 收集 `src/**/*.test.ts`；E2E 由对应平台的 Playwright project
  `custom-function-code` 收集，平台配置通过 `plugins/**/tests/e2e/<平台>/` 自动发现，包括分组目录。
- Web E2E 验证真实 JSON 产物的安装、贡献消费、刷新恢复与卸载。
- Electron real 与 Android real 依赖真实硬件；环境不可用时按门控 skip，不能替代离线集成测试。
- 公共夹具位于 `packages/test-kit/src/plugin.ts`，从 `@mamep2026/test-kit/plugin` 导入。

## 协议扩展注册说明

声明 `framing: "modbus-pdu"` 后，通过 `ctx.registries.protocol.registerPdu` 注册读写请求
PDU、响应长度规则和响应解码；同一张表即可经宿主的串口或 TCP 连接使用。传输层的 CRC、
MBAP、超时、取消、重试与通信日志由宿主统一处理，插件不得自行打开端口或持有 Transport。
