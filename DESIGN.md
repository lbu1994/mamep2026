---
name: Mamep2026
description: 面向设备调试人员的跨平台 Modbus 工作台
---

# Mamep 界面设计入口

设备调试人员常常一边观察变化的寄存器，一边修改某个地址的值。界面应让人随时看清连着哪种协议、当前连接状态、正在操作哪一行，以及下一步是否会写设备。

## 设计要求

- **状态可读。** 连接状态用文字配合状态点。操作的等待、成功和失败应有可辨认的图标或文字，失败时保留可供核对的输入。
- **读写易区分。** 用“读取”“写入”标明动作和作用范围。编辑 Data 只改变当前值，写设备需要单独操作。
- **密集数据易扫读。** 名称和说明使用界面字体，地址、数据和原始报文使用等宽字体。选中行、当前单元格焦点和输入错误各自可辨。
- **窄窗口仍可操作。** 优先保留连接状态和当前任务的操作。工具栏可换行，侧栏和日志可从抽屉打开，宽表在表内横向滚动。

## 新增一个工具页

1. 先确定用户要完成的操作和结果。插件可以从侧栏打开独立标签页。宿主负责标签和容器，插件自行实现全部内容。入口和生命周期见[插件页面](docs/architecture/ports/plugin-api/插件契约.md#251-插件页面)，页面结构见[共享界面设计](docs/architecture/presentation/ui/共享界面.md)。
2. 选用既有字体、间距、状态和焦点样式。先查[主题设计](docs/architecture/presentation/ui-theme/主题设计.md)和[基础主题定义](packages/ui-theme/src/base.ts)，再对照[共享外壳](packages/ui/src/MamepApp.tsx)、[计算器页面](plugins/crc-calculator/src/Calculator.tsx)或[原生 DOM 面板](plugins/example-panel/src/page.ts)。
3. 按任务选用项目 skill。大改版、新页面和视觉评审用 [frontend-design](.agents/skills/frontend-design/SKILL.md)，布局和窄屏适配用 [css-modern-layouts](.agents/skills/css-modern-layouts/SKILL.md)。共享 React 组件设计与评审用 [vercel-composition-patterns](.agents/skills/vercel-composition-patterns/SKILL.md)。本项目使用 Vite，[vercel-react-best-practices](.agents/skills/vercel-react-best-practices/SKILL.md) 侧重客户端渲染、状态订阅和按需加载。
