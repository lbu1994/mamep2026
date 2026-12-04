# CRC Calculator 验证记录

日期：2026-12-04。平台：Windows / PowerShell。

## 定向检查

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

## 界面验证

- Web：安装、单实例标签页、计算、错误输入、自动保存后刷新恢复、卸载回收；二进制文件及取消；
  自定义参数、深浅主题、390 像素窄窗口、折叠侧栏。截图由 Playwright 保存在测试输出目录。
- Electron：临时用户目录中的实际插件安装、隔离计算及完整进程重启恢复。
- VSCode：生产 Extension Host 与 Webview 审查未批准插件、隔离计算、宿主工作区保存及重启恢复。

## 验证边界

算法预期值来自公开 check 向量、独立位除法及 Python `zlib.crc32`，不是从待测结果生成。
50 MiB 上限通过分块控制器验证；浏览器二进制用例验证真实 FileChooser 数据，取消用例使用 4 MiB 文件。
界面单测的完整 Ant Design 应用在 jsdom 中渲染较慢，因此该用例使用独立 60 秒上限，未降低断言要求。

Android 用例已放在 `tests/e2e/android/`，本次未执行真机测试。
Electron 安装测试替换系统文件对话框返回值；VSCode 经真实宿主存储放入未批准包后由界面授权。
这些结果不代表自动化操作过系统文件选择器，也不代表四端原生文件对话框均已人工验证。
未运行全仓 `test:all`、真实设备通信或 Android 真机套件；CRC 计算不依赖设备通信。

## 页面视觉调整复核（2026-12-04）

本轮将输入、参数和结果分区，突出 HEX 读数，增加复制反馈，并沿用主程序主题。

- `pnpm --filter @mamep2026/e2e-web exec playwright test --project=crc-calculator --workers=1`：3 项通过，使用生产构建和系统 Edge。
  新增检查覆盖宽屏分栏、主要结果字号、剪贴板内容和复制反馈、窄屏纵向排列，以及恢复输入后的再次计算。
  最后调整深色主题的 HEX 文字对比度后，以 `--grep 'custom parameters'` 复跑视觉用例，1 项通过；已检查浅色、深色和窄屏截图。
- `pnpm --filter @mamep2026/ui exec vitest run src/components/PluginTool.test.tsx`：1 项通过，覆盖通用工具入口、计算、状态恢复和禁用回收。
- UI 与 CRC 插件的 TypeScript 检查通过；修改的 TypeScript 文件通过 ESLint。
- 主程序在桌面与手机布局之间切换时会重新挂载工具。测试确认文本和参数恢复后可重新计算；文件和结果仍不持久化。

本轮只修改通用工具页面的布局和显示，不改变插件 API 与 CRC 算法。
Electron、VSCode 和 Android 未在本轮重复执行；上文桌面端结果来自本次视觉调整之前的功能实现验证。
