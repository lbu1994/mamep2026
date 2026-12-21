# 寄存器表 CSV 集成测试

在仓库根目录运行以下命令。

```powershell
pnpm --filter @mamep2026/ui exec vitest run tests/integration/register-csv
```

| 文件 | 检查内容 |
| --- | --- |
| [表格状态与数据交换](register-csv.test.ts) | 四种核心表、插件类型失效、两种文件模式、四种导入方式、撤销重做、工作区容量、迟到更新、自动保存与加载、1000 个 Binary 主行 |
| [菜单与文件交互](register-csv-ui.test.tsx) | 中英文菜单、浏览器文件选择、桌面文件接口、预览与取消、迟到的打开结果、导出范围、UTF-8 错误、保存失败和平台能力提示 |

测试在 Vitest 和 jsdom 中使用真实表格组件、Store 及 CSV 服务，通过注入的 Host 和内存仓储检查副作用。
这些检查不启动原生窗口，不接入串口或 TCP 设备，也不验证 Android 文件能力。
解析边界、插件标量、范围步长和非法字段由 [CSV 单元测试](../../../../application/register-table/src/register-csv/register-csv.test.ts) 覆盖。
