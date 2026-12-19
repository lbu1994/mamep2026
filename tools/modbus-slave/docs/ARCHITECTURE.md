# Modbus 模拟从站 架构设计

两个入口分别读取工具根目录的配置文件并打开串口或 TCP 监听器。TCP 默认连接参数来自仓库的 `config/connections.json`。

协议/规则/日志/CRC 复用 `src/modbus-core.mjs`（RTU / TCP 从站单一事实源，避免规则漂移）；
行为归一化、规则顺序匹配、响应投递（含扩展行为）均在其中。算法与常量以
`packages/domain/protocol-modbus/src/crc16.ts`、`rtu-frame.ts` 为权威，修改须同步。

[RTU 入口](../modbus-rtu-slave.mjs) 将串口配置交给 [RTU 服务](../src/rtu-server.mjs)。
服务按帧间隔收集字节，检查长度、CRC 和从站地址，再调用 [RTU 请求处理函数](../src/rtu-requests.mjs)。
广播只执行允许的写操作，不发送响应。

[TCP 入口](../modbus-tcp-slave.mjs) 将监听参数交给 [TCP 服务](../src/tcp-server.mjs)。
服务按 MBAP 长度拆分数据，检查协议标识和单元地址，再调用 [TCP 请求处理函数](../src/tcp-requests.mjs)。
响应使用请求的事务标识和单元地址。

## 协议行为

- **FC03 读**：`[slave, 0x03, 0x02, valueHi, valueLo] + CRC`（共 7 字节，与 Mock 一致），返回当前寄存器值；
- **FC0x10 写**：写入后回执 `[slave, 0x10, addrHi, addrLo, 0x00, 0x01] + CRC`（共 8 字节）；
- **FC01/FC02 读位**：`[slave, fc, byteCount, ...data] + CRC`，位打包（LSB 在前，`byteCount=ceil(q/8)`），
  读线圈/离散输入；
- **FC04 读输入寄存器**：与 FC03 同构（`[slave, 0x04, byteCount, ...data] + CRC`）；
- **FC0F 写多线圈**：写入后回执 `[slave, 0x0F, addrHi, addrLo, qtyHi, qtyLo] + CRC`（共 8 字节），
  请求位打包（LSB 在前）；
- **FC65/FC66 自定义功能码**：帧结构与 FC03/FC0x10 同构（`0x65` 读 / `0x66` 写连续寄存器）；
- **异常响应**：`[slave, fc|0x80, exceptionCode] + CRC`（共 5 字节）；
- **不支持的功能码**：回异常 `0x01`（非法功能）；
- **健壮性**：CRC 校验失败静默丢弃、从站地址不匹配忽略、帧长度 < 8 字节忽略、
  串口数据分片按 RTU 3.5 字符静默间隔缓冲组帧（不假设一次收齐）。
