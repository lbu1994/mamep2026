# address-adjust 插件：表级 Address Adjust

手动安装的同进程可执行插件，提供一个表级地址变换：**发送地址 = 用户输入地址 − 1**，默认关闭。

- 包名：`@mamep2026/address-adjust`
- 插件 ID：`address-adjust`
- 变换 ID：`address-adjust:subtract-one`
- 执行方式：`same-process`（同步变换无法在隔离线程提供）
- 权限：无
- 安装方式：**用户手动安装**（Settings → Plugins → Install Plugin，选择 `release/address-adjust.json`，并在确认框中显式授权同进程执行）

插件 ID 与变换 ID 是持久兼容标识：工作区已保存的表级配置无需迁移。

## 语义

- 表级开关默认 `OFF`；每张表独立保存自己的 `addressTransform`。
- `ON` 时，用户地址 `1` 实际发送地址 `0`；通信日志同时记录用户地址与发送地址。
- 用户地址 `0` 无法再减 1，变换返回结构化错误 `ADDRESS_ADJUST_UNDERFLOW`（`validation`），保留用户输入并拒绝发送请求。
- 插件禁用、卸载或表配置失效后，宿主不再解析旧变换；请求会因变换不可用而失败，不会静默按原地址发送。
- 变换由插件注册，核心与协议层只接收最终已验证的发送地址，不了解 `− 1` 规则。

## 文件结构

| 文件 | 用途 |
| --- | --- |
| `src/plugin.ts` | 单文件 entry：导出 `manifest` 与 `activate(ctx)`，经 `ctx.registries.addressTransform` 注册变换 |
| `src/address-adjust-transform.ts` | 变换实现与 resolver（`resolveAddressAdjustTransform` / `createAddressAdjustResolver`） |
| `src/plugin.test.ts` | manifest、注册、重复注册隔离、变换语义单测 |
| `tests/integration/lifecycle-integration.test.ts` | 批准、启停、快照、宿主重建与卸载持久化 |
| `tests/integration/session-integration.test.ts` | 经真实 `RtuSessionHost` 验证表级开关、实际发送地址、地址 0 下溢、插件停用后的请求中断 |
| `tests/e2e/web/address-adjust.spec.ts` | 浏览器端表工具栏、每表独立、刷新恢复、移动视口菜单可见性 |

## 构建

```powershell
pnpm build:plugins
```

产物：`plugins/address-adjust/release/address-adjust.json`。
构建脚本按目录扫描插件，目录名与插件 ID 可以不同；可执行产物的文件名始终使用插件 ID。

## 测试

```powershell
pnpm --filter @mamep2026/address-adjust test
pnpm --filter @mamep2026/address-adjust test:e2e:web
```

- `test` 收集插件目录内的 Vitest 单元与集成测试。
- `test:e2e:web` 先构建插件产物，再由 `@mamep2026/e2e-web` 的 `address-adjust` Playwright project 运行 `tests/e2e/web`。
- 公共夹具位于 `packages/testing/test-kit/src/plugin.ts`，从 `@mamep2026/test-kit/plugin` 导入。
- Electron / VSCode / Android 的宿主执行、存储与真机行为不属于本插件的离线测试范围；对应平台 E2E 使用各自的合成夹具或真实设备验证。
