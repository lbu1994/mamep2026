# Modbus 模拟从站

在本机模拟 RTU 或 TCP 从站，供 Mamep2026 调试通信。

## 功能

- **Modbus RTU 从站**（`modbus-rtu-slave.mjs`）：默认挂载 **COM5**，配合 com0com
  虚拟串口对 **COM4 ↔ COM5**，让 Mamep2026 应用（连接 COM4）走真实串口完成 RTU 调试闭环。
- **Modbus TCP 从站**（`modbus-tcp-slave.mjs`）：默认监听 **127.0.0.1:1502**（host/port/
  unitId 取自 `config/connections.json` 的 `tcp-local-slave`），让桌面端走真实 TCP 闭环。

## 安装

在仓库根执行 `pnpm install`。TCP 模拟无需串口。使用虚拟串口时需已配置 COM4 与 COM5，启动前确认端口空闲。

## 快速开始

在仓库根执行 `node tools/modbus-slave/modbus-tcp-slave.mjs`。客户端连接 `127.0.0.1:1502`，使用站号 1。按 Ctrl+C 退出。

## 常用示例

```powershell
# RTU 从站（默认 COM5，读取脚本同目录 modbus-slave.config.json）
node tools/modbus-slave/modbus-rtu-slave.mjs

# RTU 从站回环自测：同进程开 COM4（主）+ COM5（从），脚本化断言全部行为清单
node tools/modbus-slave/modbus-rtu-slave.mjs --self-test

# TCP 从站（默认 127.0.0.1:1502，host/port/unitId 取自 config/connections.json 的 tcp-local-slave）
node tools/modbus-slave/modbus-tcp-slave.mjs

# TCP 从站回环自测：同进程开主站（临时端口）+ 从站，脚本化断言全部行为清单
node tools/modbus-slave/modbus-tcp-slave.mjs --self-test

# TCP 从站自定义端口
node tools/modbus-slave/modbus-tcp-slave.mjs --port 1503
```

启动日志示例（RTU，默认 `logLevel: "info"` + `logFrames: true`，收发帧为十六进制）：

```
从站已启动: COM5 @ 9600 8N1，从站地址 1
初始寄存器: 0x0000=0x04D2, 0x0001=0x0000
从站就绪，等待请求。Ctrl+C 退出。
[RX] 01 03 00 00 00 01 84 0A
[TX] 01 03 02 04 D2 3A D9
```

TCP 从站启动日志：

```
从站已启动: 127.0.0.1:1502，unitId 1。Ctrl+C 退出。
```

## 参数

RTU 从站（`modbus-slave.config.json`）字段：

| 字段              | 默认值   | 说明                                                                                              |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `port`            | `"COM5"` | 从站挂载的串口                                                                                    |
| `baudRate`        | `9600`   | 波特率                                                                                            |
| `dataBits`        | `8`      | 数据位（5–8）                                                                                     |
| `stopBits`        | `1`      | 停止位（1/1.5/2）                                                                                 |
| `parity`          | `"none"` | 校验位（none/even/odd/mark/space）                                                                |
| `slaveAddress`    | `1`      | 从站地址（0–255；地址 0 为广播：仅执行 FC10/FC0F 写入，不回帧；其他请求忽略）                      |
| `responseDelayMs` | `0`      | 模拟设备响应延迟（毫秒）                                                                          |
| `logLevel`        | `"info"` | debug/info/warn/error                                                                             |
| `logFrames`       | `true`   | 是否输出收发帧十六进制（`[RX]`/`[TX]`）                                                           |
| `registers`       | `{}`     | 初始寄存器值：`{ "<十进制地址>": <值> }`，默认 0（配置文件含 ASCII 字符串区 0x0010–0x001F，见下） |
| `rules`           | 见下     | 地址区间 → 读写行为；缺省时与 `DEFAULT_MOCK_RULES` 相同                                           |

TCP 从站（`modbus-tcp-slave.config.json`）字段：

| 字段                       | 默认值                                         | 说明                                                         |
| -------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| `host` / `port` / `unitId` | `config/connections.json` 的 `tcp-local-slave` | 监听地址/端口/应答 unitId（命令行 `--host`/`--port` 可覆盖） |
| `responseDelayMs`          | `0`                                            | 模拟设备响应延迟（毫秒）                                     |
| `logLevel` / `logFrames`   | `"info"` / `true`                              | 日志                                                         |
| `registers` / `rules`      | 同 RTU                                         | 初始寄存器 / 地址区间规则                                    |

`rules` 中 `read`/`write` 行为枚举（与 Mock 的 `MockOpBehavior` 对齐 + 扩展）：

- `"normal"` — 正常：返回成功响应
- `{ "exception": <code> }` — 返回指定 Modbus 异常码（0x01 非法功能 / 0x02 非法数据地址 / 0x03 非法数据值）
- `{ "writeValueGate": <max> }` — 写专用：值 ≤ max 成功，超出回异常 0x03；读按正常处理
- `"write-ignore"`（或 `{ "writeIgnore": true }`）— **写专用**：写回执成功但**不实际写入**
  （模拟设备「写不生效」——写入后回读仍为旧值）；读按正常处理。用于写后回读（Verify）校验：
  写 0x0100 返回成功帧，再读仍为旧值
- `"no-response"` — 不回任何帧（触发请求超时/重试路径）
- `{ "delayedResponse": <ms> }` — **扩展**：该区间响应延迟 ms 后再发（如 2500ms > 应用
  1000ms 超时 × 重试（retryCount=1）总窗口 2000ms → 主站超时/重试后迟到帧被丢弃，验证迟到
  响应路径；注意须落在重试总窗口外——RTU 无事务 ID，落在窗口内会被重试消费）
- `{ "splitResponse": { "chunkSize": n, "chunkDelayMs": m } }` — **扩展**：响应帧按
  chunkSize 字节拆段、间隔 m ms 发送（模拟半包/粘包，验证主站组帧健壮性）

默认地址区间规则（与 `DEFAULT_MOCK_RULES` 一一对应）+ 扩展区间（配置文件自带）：

| 区间            | 读          | 写                           | 用途                                                 |
| --------------- | ----------- | ---------------------------- | ---------------------------------------------------- |
| `0x0000–0x000f` | 成功        | 成功                         | 正常区                                               |
| `0x0100–0x010f` | 成功        | 异常 0x02                    | 只读区                                               |
| `0x0200–0x020f` | 异常 0x02   | 成功                         | 只写区                                               |
| `0x0300–0x030f` | 异常 0x02   | 异常 0x02                    | 寄存器不存在                                         |
| `0x0400–0x040f` | 成功        | 值须 ≤ 0x7FFF，超限异常 0x03 | 非法数据值                                           |
| `0x0500–0x050f` | 异常 0x01   | 异常 0x01                    | 不支持功能                                           |
| `0x0600–0x060f` | 无响应      | 无响应                       | 设备无响应（超时/重试）                              |
| `0x0700–0x070f` | 延迟 2500ms | 延迟 2500ms                  | 扩展：延迟/迟到响应（须 > 重试总窗口）               |
| `0x0800–0x080f` | 拆段 2B/5ms | 拆段 2B/5ms                  | 扩展：半包/粘包                                      |
| `0x0900–0x090f` | 成功        | 回执成功但不落盘             | 写忽略区（写入后回读仍为旧值，写后回读 Verify 校验） |

基础表（靠 `tableType` 与保持寄存器区分，地址空间与上表 `0x0000–0x000f`
重叠）：

| 表类型（`tableType`） | 读           | 写           | 用途               |
| --------------------- | ------------ | ------------ | ------------------ |
| `coil`                | 成功（FC01） | 成功（FC0F） | 线圈表             |
| `discrete-input`      | 成功（FC02） | 异常 0x02    | 离散输入（只读）   |
| `input-register`      | 成功（FC04） | 异常 0x02    | 输入寄存器（只读） |

自定义功能码：`0x65` 读 / `0x66` 写连续寄存器，走保持寄存器（通用）规则。

**ASCII 字符串区**：保持寄存器 `0x0010–0x001F`（16 个连续寄存器 = 32 字符，
内容 `MAMEP2026 MODBUS ASCII STRING OK`）。该区间**未命中任何规则** → 按「规则外回退正常行为」
读写均正常，**无需新增规则**；两份配置文件的 `registers` 初值与此一致（单一事实源为
`src/modbus-core.mjs` 的 `ASCII_STRING_REGION`，JSON 无法引用常量，改动须同步）。
应用侧读法：范围行地址填 `0010-001F`（HEX）或 `16-31`（DEC）+ Type 选 `String` → 一次 FC03
读回 16 个寄存器，Data 列直接显示该字符串。

> 字符串类型语义：**ASCII、每寄存器 2 字符、高字节在前、不足补空格**；
> 非 ASCII（如中文）不支持。因此把**数值寄存器**按 `String` 读会显示控制字符/高位字符
> （看起来像乱码）——这是数据类型不匹配，不是缺陷。

规则按数组顺序匹配，第一条命中生效；同表类型专用规则优先于通用规则（无 `tableType`），
规则外地址回退为正常行为。

### 与应用联调

> **一键启动（推荐）**：`scripts/dev/dev-with-slave.mjs` 会同时拉起 Vite dev server、RTU 从站
> （COM5）与 TCP 从站（`config/connections.json` 的 `tcp-local-slave`），并在启动前探测
> TCP 目标——端口可监听则自启、已有可应答从站则复用、被非 Modbus 服务占用则告警跳过。
> 对应根脚本：`pnpm dev:slave`（网页）/ `pnpm dev:electron:slave` / `pnpm dev:vscode:slave`。
> 该脚本也提供 `--self-test`（`pnpm test:slave`）：拉起 RTU + TCP 从站并断言均就绪（exit 0/1）。

手动逐个启动（可选）：

1. 启动从站（挂 COM5）：
   ```powershell
   node tools/modbus-slave/modbus-rtu-slave.mjs
   ```
   （如需 TCP 从站另启：`node tools/modbus-slave/modbus-tcp-slave.mjs`）
2. 启动网页端 dev server：`pnpm dev`（http://localhost:5173）。
3. 在应用连接 COM4：
   - **浏览器 Web Serial**：连接设置弹窗中选 **COM4**（系统选口，注意确认实际选中 COM4）；
   - **Electron / VSCode**：串口下拉枚举后自动选择 COM4（Electron 经主进程 select-serial-port
     最小授权；VSCode 经 Extension Host serialport 枚举），确认实际选中的是 COM4；
   - 连接参数须与从站一致（9600/8N1，从站地址 1）。
4. 完成读、写、轮询（WP）、Trace、通信日志闭环；`0x0600–0x060f` 无响应区间可验证
   请求超时/重试路径（与 dev Mock 的 NoResponse 场景一致）；`0x0700–0x070f` 延迟区间、
   `0x0800–0x080f` 分片区间验证迟到响应与半包/粘包组帧。

#### 真实端口 e2e（自动化）

三端真实端口 e2e 由 `scripts/test/e2e-real.mjs` 统一编排：预检（COM4/COM5 存在、TCP 端口可
监听）→ 自动拉起从站（RTU: COM5 / TCP: 127.0.0.1:1502）→ 跑对应端测试 → 回收从站；
缺环境时 SKIP 提示不失败。命令见根 package.json（`pnpm test:e2e:real` 及三端
`test:e2e:*:real`）。浏览器端启动时需在系统串口选择器手动选中 COM4 一次（Web Serial
授权无法自动化），选择结果记录于 localStorage，运行内复用。

> 注意：浏览器 Web Serial 选口为系统授权流程，无法由 Playwright 自动化，需人工确认选中的是 COM4。

## 常见问题

- **`无法打开串口 COM5`**：端口被占用（应用已连接 COM5？）或不存在；确认从站端口空闲、com0com 对已建立。
- **应用连不上 / 读超时**：确认应用与从站串口参数一致（9600/8N1、从站地址 1），且应用实际选中 COM4。
- **日志看不到收发帧**：`logFrames` 置 `true`，或 `logLevel` 降到 `debug`。
- **按 `String` 读到「乱码」**：字符串类型为 ASCII、每寄存器 2 字符（高字节在前）。若寄存器里存的
  是数值（如 `1234` = `0x04D2` → 控制字符 + `Ò`）或中文等非 ASCII 数据，必然显示不可读字符；
  请改用内置字符串区 `0x0010–0x001F`（Type 选 `String`）验证——中文不在支持范围内。

## 开发与实现

- [开发指南](docs/DEVELOPMENT.md)
- [架构设计](docs/ARCHITECTURE.md)
