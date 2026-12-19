# Serial Picker Agent 架构设计

[入口程序](../src/Program.cs) 读取命令行参数，通过 FlaUI/UIA3 查找目标 Edge 窗口。导出模式读取可访问性节点，选择模式匹配端口并触发确认按钮。查找窗口超时后返回错误。
