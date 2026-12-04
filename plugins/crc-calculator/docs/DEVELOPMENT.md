# CRC Calculator 开发指南

## 开发与构建

在仓库根安装工作区依赖后执行 `pnpm build:plugins`，安装
`plugins/crc-calculator/release/crc-calculator.json`。包使用现有版本化 JSON 格式及
源码 SHA-256，不修改主程序启动代码来自动安装插件。

插件使用 `tools` 贡献点和 `handleToolRequest`。界面只描述字段和输出，不导入 React，
不直接调用 DOM、文件、网络或设备 API。公共依赖必须通过包的公开导出访问。

## 测试归属

- `tests/unit/`：CRC 标准向量、独立位除法参考、编码及输入校验。
- `tests/integration/`：真实控制器、注册表、生命周期、隔离 Worker 与实际入口打包。
- `tests/e2e/{web,electron,vscode,android}/`：插件在四个平台的实际界面流程。
- 插件专属辅助代码位于 `tests/e2e/helpers.ts`；平台通用启动夹具通过公开包导出复用。

主程序的通用工具渲染、文件边界、消息及生命周期测试放在 `plugins` 外对应包中。
Vitest 只收集 unit/integration，Playwright 只收集 e2e，避免重复执行。

## 检查命令

在仓库根执行：

```powershell
pnpm --filter @mamep2026/crc-calculator test
pnpm --filter @mamep2026/crc-calculator typecheck
pnpm --filter @mamep2026/crc-calculator lint
pnpm --filter @mamep2026/crc-calculator test:e2e:web
pnpm --filter @mamep2026/crc-calculator test:e2e:electron
pnpm --filter @mamep2026/crc-calculator test:e2e:vscode
pnpm --filter @mamep2026/crc-calculator test:e2e:android
```

Web 使用系统 Edge。若本机代理影响 localhost 检测，设置
`$env:NO_PROXY = 'localhost,127.0.0.1,::1'`。定向 Web 测试可通过
`$env:MAMEP_E2E_PORT = '5198'` 使用空闲端口；不要停止他人的开发进程。

Electron 使用生产构建和临时用户目录。VSCode 使用生产 Webview，默认可执行文件为
`C:/Program Files/Microsoft VS Code/Code.exe`，可用 `MAMEP_VSCODE_EXECUTABLE` 覆盖。
Android 需要已授权真机，沿用平台 APK 构建和 CDP 流程，不包含在默认全量三端编排中。

## 调试与验证限制

优先查看字段错误、插件管理页加载错误及保留的 Playwright trace。不要记录输入文本或
文件内容到应用日志。单测不证明 Webview CSP、系统文件选择器或真机行为可用。

Web 文件测试通过 FileChooser 投递原始字节；Electron 安装测试替换系统对话框返回值。
VSCode 将未批准包写入真实插件存储，再通过界面审查权限；这不代表自动化操作过系统文件
对话框。Android 通过真实 Webview 的文件输入投递安装包，系统选择器的人工操作需另行验证。

运行结果见 [验证记录](VALIDATION.md)，不写入架构文档。
