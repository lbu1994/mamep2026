# Electron 串口探针

在 Electron 主进程中检查原生串口绑定和虚拟串口的通信。

## 功能

枚举串口，打开串口，启动 RTU 模拟从站并读取寄存器。

## 安装

在仓库根执行 `pnpm install`。使用已配置且空闲的 COM4、COM5 虚拟串口对。

## 快速开始

在仓库根执行 `pnpm prototype:electron`。

## 常用示例

从其他工作目录执行 `pnpm --dir C:\Hugh\mamep2026 prototype:electron`。

## 参数

主站参数来自 `config/connections.json` 的 `rtu-com4-master`。模拟从站使用 COM5。

## 常见问题

若出现 `LOAD FAILED`，检查原生绑定与 Electron 的 ABI 是否一致。见[开发指南](docs/DEVELOPMENT.md)。

## 开发与实现

- [开发指南](docs/DEVELOPMENT.md)
- [架构设计](docs/ARCHITECTURE.md)
