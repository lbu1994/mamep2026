# Example Panel

这个示例展示了如何在插件里用原生 DOM 编写底部面板和设置页。

## 构建和安装

在仓库根执行 `pnpm build:plugins`。打开设置中的插件管理，选择 `plugins/example-panel/release/manifest.json` 并检查安装权限。这个文件包含可执行页面资源和摘要。不要选择目录根部的开发清单。

## 使用

在底部的 Plugins 页签打开 Example Panel。点击按钮后，页面显示当前点击次数。在插件管理中打开 Panel preferences，点击按钮可将每次增加的数值切换为 1 或 2。设置保存在本插件的应用存储中，每个面板单独计数。切换语言或主题后，已打开的页面随之更新。

## 实现

- [清单](src/plugin.ts) 在 `panels` 和 `settingsPages` 中分别声明页面 ID、标题和入口 `page.js`。
- [页面](src/page.ts) 导出 `mount(root, context)`，在自己的容器中创建按钮，订阅语言和主题变化，释放时取消订阅。
- [构建入口](src/build.mjs) 调用[页面打包器](../../packages/plugin/plugin-ui/src/build-page.mjs)，将页面和 SDK 打入同一个 v0 资源包。此例无需 Worker。
- [页面契约](../../docs/architecture/ports/plugin-api/插件契约.md#6-页面运行时) 列出可用能力与生命周期。
