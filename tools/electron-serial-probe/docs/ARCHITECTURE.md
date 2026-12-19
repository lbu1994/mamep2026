# Electron 串口探针 架构设计

入口 `electron-serial-probe.mjs` 相对脚本路径定位仓库和 `tools/modbus-slave/`。主进程加载串口绑定后启动 Node 从站进程，发送 FC03 请求并核对响应。退出时关闭串口并停止从站。
