# Serial Picker Agent

在 Windows 上使用 UI 自动化选择 Edge 的 Web Serial 端口。

## 功能

可导出窗口控件树，或按端口名选择指定设备并确认。

## 安装

安装 .NET 8 SDK，在仓库根执行 `pnpm build:serial-picker-agent`。

## 快速开始

打开 Edge 的串口选择器。使用主进程 PID 替换下方示例中的占位符，先检查窗口树。

## 常用示例

手工探测：

```powershell
dotnet run --project .\tools\serial-picker-agent\SerialPickerAgent.csproj -c Release -- `
  --pid <msedge-main-pid> --dump --port COM4 --output .\test-reports\serial-picker-ui-tree.json
```

自动选择：

```powershell
dotnet run --project .\tools\serial-picker-agent\SerialPickerAgent.csproj -c Release -- `
  --pid <msedge-main-pid> --select --port COM4
```

## 参数

`--pid` 指定进程，`--port` 指定端口，`--dump` 导出节点，`--output` 指定输出文件。
`--select` 执行选择，`--confirm-only` 仅确认。可用 `--title-regex`、`--confirm-regex` 和 `--timeout-ms` 限定匹配和等待时间。

## 常见问题

找不到窗口时，核对主进程 PID、选择器是否已打开以及窗口标题。

## 开发与实现

- [开发指南](docs/DEVELOPMENT.md)
- [架构设计](docs/ARCHITECTURE.md)
