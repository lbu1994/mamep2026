# Unix 时间戳验证

## 约定

- Type 使用 `unix-timestamp`，2 个寄存器表示 32 位无符号秒，4 个寄存器表示 64 位无符号毫秒。
- 日期输入和显示固定使用 UTC；字序为高字在前，字内高字节在前。
- 超过 `9999-12-31 23:59:59.999 UTC` 的值使用精确十进制整数。
- 日期选择器毫秒步进为 1，改日期不得把已有 `.123` 改为 `.100`。

## 自动化用例

| 层级 | 用例入口 | 验证内容 |
| --- | --- | --- |
| 转换 | [unix-timestamp.test.ts](../../packages/domain/data-conversion/src/unix-timestamp.test.ts) | 纪元、32 位上界、闰年、非法日期、精度拒绝、日期上界、64 位最大值、错误 word 和数量 |
| 寄存器表 | [unix-timestamp.test.ts](../../packages/application/register-table/src/operations/unix-timestamp.test.ts) | 类型切换、子行编辑、范围变化、轮询、错误响应不覆盖 Data |
| 读写 | [table-service.test.ts](../../packages/application/register-table/src/operations/table-service.test.ts) | FC03/FC10、逐 word 回读比较、批读及报文字节 |
| 剪贴板 | [row-clipboard.test.ts](../../packages/application/register-table/src/operations/row-clipboard.test.ts) | CSV 和粘贴保留类型、数量及精确文本 |
| 工作区 | [schema.test.ts](../../packages/application/workspace/src/schema.test.ts) | 导出、导入、再导出保持类型、原始 word 和整数文本 |
| UI | [RegisterTable.unix-timestamp.test.tsx](../../packages/presentation/ui/src/features/register-table/components/RegisterTable.unix-timestamp.test.tsx) | 日期输入、整数回退、非法草稿、范围缩小后的精度错误、读取覆盖草稿、撤销重做 |
| 宿主 | [host-assembly.test.ts](../../apps/web/src/platform/host-assembly.test.ts) | 错误响应长度记录失败并保留 Data |
| 浏览器 | [unix-timestamp.spec.ts](../../tests/e2e-web/tests/register-table/unix-timestamp.spec.ts) | 系统 Edge、上海/纽约时区、选项禁用、日期弹层确认、毫秒保持、模拟设备读写、整数回退、Trace 精度 |

## 执行命令

在仓库根目录使用 PowerShell：

```powershell
pnpm --filter @mamep2026/data-conversion test
pnpm --filter @mamep2026/register-table test
pnpm --filter @mamep2026/workspace exec vitest run src/schema.test.ts
pnpm --filter @mamep2026/ui exec vitest run src/components/RegisterTable.unix-timestamp.test.tsx src/components/RegisterTable.data-regression.test.tsx src/type-split.test.ts src/trace-statistics.test.ts
pnpm --filter @mamep2026/web exec vitest run src/host-assembly.test.ts
pnpm typecheck
pnpm lint
pnpm build
$env:NO_PROXY = 'localhost,127.0.0.1,::1'
pnpm --filter @mamep2026/e2e-web exec playwright test unix-timestamp.spec.ts --project=functional --workers=1
```

浏览器测试由现有 Playwright 配置构建 `e2e` 模式生产产物并启动预览，默认端口为 5173。
若端口已有服务，不终止现有进程；使用仓库外临时配置修改预览端口和 `webServer.url`，
并通过 `MAMEP_TIMESTAMP_E2E_URL` 指定相同的页面地址。代理环境下应让本地地址绕过代理。

## 验证边界

转换、服务和宿主用例使用离线数据或 Fake Transport；浏览器用例使用 mock transport。
这些结果证明软件转换和 UI 路径，不代表真实串口、TCP 设备或 Electron、VSCode、Android
宿主验证。真实设备联调须单独记录请求、响应、结果及临时设置恢复情况。

## 2026-12-03 执行记录

| 检查 | 结果 |
| --- | --- |
| `data-conversion` 单元测试 | 138 项通过 |
| `register-table` 单元测试 | 238 项通过 |
| 工作区 Schema 测试 | 46 项通过 |
| 宿主装配测试 | 21 项通过 |
| UI 表格、Store、类型、Trace 统计及帮助回归 | 231 项通过 |
| 最终时间戳编辑器及读取草稿回归 | 19 项通过；与上一行存在重叠，不累加 |
| 系统 Edge 定向浏览器验证 | 上海、纽约时区各 1 项，2 项通过；使用 `e2e` 模式生产构建和模拟设备 |
| 类型检查 | 全仓 33 个任务通过；最终 UI 和浏览器测试包类型检查通过 |
| Lint | 全仓通过；最终编辑器和浏览器用例增量检查通过 |
| Web 生产构建及包体积预算 | 通过 |
| 文档相对链接、`git diff --check` | 通过 |

浏览器运行使用独立 5187 端口和仓库外临时 Playwright 配置，并为本地地址设置 `NO_PROXY`。
日期弹层改日期保持 `.123` 毫秒，非法日期草稿不清空；输入修正、点击外部提交、64 位
整数回退及 Trace 精度均包含在浏览器断言中。未执行真实设备联调或其他三端 E2E。
