# memobus_rom_ram_enter 插件：MEMOBUS ROM/RAM Enter

手动安装的独立插件，提供 **Enter ROM** 和 **Enter RAM** 两个寄存器表工具栏动作。

- 插件 ID：`memobus_rom_ram_enter`
- 显示名：Memobus ROM/RAM Enter
- 执行方式：`same-process`（工具栏动作处理器只在本地同进程运行时提供）

## 功能

| 动作      | 动作 ID             | 目标寄存器 | 写入值 | 语义                                          |
| --------- | ------------------- | ---------- | ------ | --------------------------------------------- |
| Enter ROM | `memobus.enter-rom` | `0900H`    | `0`    | 参数写入 EEPROM，同时使 RAM 上的数据生效      |
| Enter RAM | `memobus.enter-ram` | `0910H`    | `0`    | 参数不写入 EEPROM，仅更新 RAM；断电后变更失效 |

- 两个动作直接显示在表格工具栏，无二次确认，不回读，也不触发整表轮询刷新。
- 写入经 `PluginCommunicationApi` 进入统一调度器、超时/取消和通信日志；插件不直接访问串口或 TCP。
- `0900H` 受 EEPROM 写入次数限制（安川手册：约 10 万次），请避免频繁触发 Enter ROM。

协议细节见 [安川 MEMOBUS 公开协议参考 §3](../../docs/ref/安川MEMOBUS公开协议参考.md#3-确定指令enter寄存器-0900--0910)。

## 适用表

两个动作不声明 `targetTableType` / `targetTableTypes`，因此宿主在所有表类型上都显示按钮：核心保持寄存器、线圈、离散输入、输入寄存器，以及所有插件表。

动作属于设备级命令，执行时固定走当前连接的标准 Modbus 路由：

- RTU：FC10 写 `0900H` / `0910H`；
- TCP：MBAP + FC10；
- 不使用当前表类型的协议 codec，不套用表级 Address Adjust，也不受表是否只读影响；
- 从站地址 / Unit ID 仍取当前表。

安川协议、非连续读写表类型和寄存器手册仍由 `memobus-reg-non-contiguous-rw` 等插件提供；本插件不再依赖某个具体表类型 ID。

## 权限

- `ui-contribution`：声明工具栏动作和命令元数据；
- `communication`：读取当前活动会话并提交请求；
- `device-write`：允许写设备；缺任意一项时动作返回 `PLUGIN_PERMISSION_DENIED`，不会发送请求。

`executionRequirements` 固定为 `same-process`。本插件不注册 codec、dataType 或地址变换，但工具栏动作处理器 `handleToolbarAction` 目前只由同进程本地运行时提供；隔离运行时下按钮不可执行。

## 构建与验证

从仓库根运行：

```powershell
pnpm build:plugins
```

产物为 `plugins/memobus-rom-ram-enter/release/memobus_rom_ram_enter.json`（`release/` 不提交）。

插件单测与生命周期测试：

```powershell
pnpm --filter @mamep2026/memobus-rom-ram-enter test
pnpm --filter @mamep2026/memobus-rom-ram-enter typecheck
```

Playwright 集成测试（会先执行 `pnpm build:plugins`）：

```powershell
pnpm --filter @mamep2026/memobus-rom-ram-enter test:e2e:web
```

用例位于 `tests/e2e/web/enter.spec.ts`，实际打开浏览器页面，安装协议插件和本插件，验证安装落盘、刷新恢复、Enter ROM/RAM 请求帧以及卸载后的入口回收。
