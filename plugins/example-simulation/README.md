# 仿真信号示例插件

插件为虚拟从站提供温度、电压、电流和开关量。它不访问真实设备。

## 安装与使用

1. 在仓库根目录执行 `pnpm build:plugins`。
2. 在正常页面的「设置 → 插件」中手动安装 [example-simulation.json](release/example-simulation.json)，确认隔离执行。
3. 打开「设置 → 工作区 → 进入仿真模式」。点击顶栏「仿真中」，添加地址规则。
4. 选择站号 1、保持寄存器、地址 15 至 17，数据来源选「传感器组」。应用设置，在表中添加相同地址并读取。
5. 读取地址除以 3 的余数为 0、1、2 时，分别返回温度、电压、电流。线圈和离散输入返回 0 或 1。手动写入的值优先，勾选清除手动值可恢复生成。

## 编写生成器

[插件入口](src/plugin.ts)使用 `definePlugin` 声明 `contributes.simulationGenerators`。每项提供局部 `id` 和本地化 `title`。宿主将规则保存为 `<pluginId>:<id>`。

可执行入口导出 `manifest`、`activate` 和符合 `SimulationGenerator` 签名的 `generate(id, request)`。宿主传入局部生成器 ID 和下列字段。

| 字段 | 含义 |
| --- | --- |
| `slaveAddress` | 从站地址 1 至 247 |
| `tableType` | 四种核心表类型之一 |
| `startAddress` | 地址转换后的首地址 |
| `quantity` | 连续原始字或位的数量 |
| `simulationTimeMs` | 当前采样的仿真时间，单位为 ms |

函数返回数组或解析为数组的 Promise。按地址递增返回恰好 `quantity` 项，字为 0 至 65535 的整数，位为 0 或 1。跨规则或手动覆盖的读取会分段调用。插件无需拼装报文。

失效、停用、返回错误或超时会使读取失败。宿主保留规则，不自动改用其他数据源。重新启用相同贡献后可继续读取。插件只能在正常页面安装和管理。
