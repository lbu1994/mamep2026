# Node Serial 适配

## 1. Node Serial Adapter

> 实现边界：`packages/platform/platform-node` 提供 `NodeSerialTransport`、`NodePlatformHost`、
> 错误映射、能力描述和注入式 `SerialPortLike` 隔离面。
>
> - VSCode 使用 Node Serial Adapter；
> - Electron RTU 使用 Renderer Web Serial Adapter。

`packages/platform/platform-node` 的 Node Serial Adapter 供 VSCode 使用；Electron RTU 使用 Web Serial Adapter。

## 2. 选型与封装边界

确定使用 `serialport@13`，由 `serialport`、`@serialport/bindings-cpp` 和 `@serialport/stream` 提供跨平台枚举、打开、读写与原生绑定。选择依据是：

- MIT 许可证，支持 Windows、macOS 和 Linux；
- TypeScript 类型和 Node.js 流接口完整；
- 端口信息包含原始 path，并可携带厂商、序列号、PnP 和 USB 元数据；
- 具备 `DisconnectedError` 和关闭事件，可映射设备拔出；
- 可封装为业务无关适配器，不让库类型进入 Domain、Application、UI、工作区或插件 API；
- 现有 pnpm workspace 已允许其原生绑定构建。

具体依赖只在 `packages/platform/platform-node` 的串口适配器内出现。测试通过注入式 `SerialPortLike` / `SerialPortFactoryLike` 隔离真实库，真实实现只在 `real-serial-port.ts`；`NodeSerialTransport` 只处理字节、连接状态和结构化错误。

Electron Main 与 VSCode Extension Host 可以共享：

- `SerialPortLike` 与工厂契约；
- `NodeSerialTransport`；
- `NodePlatformHost` 串口部分；
- 错误映射与 `NodeSerialCapabilities`；
- Fake/虚拟串口测试和连接释放逻辑。

不得共享 Electron IPC、VSCode Webview RPC、Host 生命周期、打包配置或已编译原生模块。Electron 与 VSCode 的 Node ABI 不同，必须在各自宿主环境中安装、重建和打包绑定。

该适配器在 `TransportPort.kind` 中使用 `"node-serial"`，上层通信会话只依赖统一 TransportPort。能力声明只能帮助 UI 展示和参数预校验，实际打开结果仍是最终事实；未知底层错误保留技术信息并映射为通用串口错误。

职责：

1. 枚举系统串口；
2. 完整保留系统返回的串口路径；
3. 支持 COM10 及以上；
4. 打开和关闭串口；
5. 串口错误映射；
6. 设备拔出检测；
7. 写入和 drain；
8. 数据事件转为 Uint8Array；
9. 防止重复打开；
10. 保证关闭操作幂等。

COM10 以上不得通过手工拼接不完整路径实现。应直接使用成熟串口库枚举和打开时提供的原始 path。

Windows、macOS 和 Linux 下均把端口路径视为不透明字符串，不在领域层解析其命名格式。


## 3. Node Serial 接入与验证

Node Serial Adapter 通过统一 `TransportPort` 为宿主提供 Modbus RTU 字节传输，重点保证跨平台串口枚举、原生模块兼容、资源释放及异常处理能力。

### 3.1 串口库验证

对候选 Node.js 串口库验证以下内容：

- 项目仍处于维护状态；
- 提供完整 TypeScript 类型；
- 支持 Windows、macOS 和 Linux；
- 支持 Electron 主进程；
- 支持 VSCode Extension Host；
- 支持当前目标 Node.js 版本；
- 支持目标 Electron ABI；
- 能够在 Windows x64 和 arm64 环境构建或安装；
- 能够在 macOS x64 和 arm64 环境构建或安装；
- 能够在主流 Linux x64 和 arm64 环境构建或安装；
- 许可证符合项目开源和二进制分发要求；
- 串口枚举、打开、读取、写入和关闭 API 稳定；
- 能够检测串口打开失败、设备拔出和读写异常；
- 不要求 UI 层直接依赖串口库。

候选库必须由 platform-node 中的适配器封装，不允许其类型或对象进入 Domain、Application、UI、工作区数据或插件公开 API。

### 3.2 串口枚举

验证系统串口枚举结果是否能够完整提供：

- 系统原始端口路径；
- 友好的显示名称；
- 厂商标识；
- 产品标识；
- USB Vendor ID；
- USB Product ID；
- 序列号；
- 即插即用标识；
- 所在路径或其他平台可用信息。

除端口路径外，其他字段均视为可选信息，不得假设所有操作系统或驱动都会提供。

枚举逻辑必须满足：

1. 空列表可以正常返回；
2. 单个端口可以正常显示；
3. 多个端口可以稳定排序；
4. 刷新后新增端口能够出现；
5. 刷新后已拔出的端口能够消失；
6. 枚举失败返回结构化错误；
7. 单个端口元数据缺失不影响整个列表；
8. 不通过猜测端口名称判断设备类型；
9. 不使用数组索引作为端口标识；
10. 不缓存已经失效的端口对象。

推荐将系统返回的原始端口路径作为运行时连接标识，将显示名称作为独立字段提供给 UI。

### 3.3 跨平台端口路径

验证不同平台的端口路径，包括但不限于：

- Windows：COM1、COM10 等；
- macOS：/dev/cu.* 和 /dev/tty.*；
- Linux：/dev/ttyUSB*、/dev/ttyACM* 和其他系统实际提供的路径。

设计要求：

1. 端口路径只由平台适配层处理；
2. Domain 层不解析路径格式；
3. UI 不根据路径前缀决定操作系统；
4. 工作区不依赖端口路径实现自动连接；
5. 路径比较遵循平台实际规则；
6. 不将 Windows 的 COM 规则应用于 macOS 或 Linux；
7. 不将 /dev 路径规则应用于 Windows；
8. 端口显示名称与用于打开的真实路径分离。

### 3.4 串口参数支持

验证以下基础参数：

- 波特率：1200；
- 波特率：2400；
- 波特率：4800；
- 波特率：9600；
- 波特率：19200；
- 波特率：38400；
- 波特率：57600；
- 波特率：115200；
- 数据位：7；
- 数据位：8；
- 停止位：1；
- 停止位：2；
- 校验位：None；
- 校验位：Even；
- 校验位：Odd；
- 流控：OFF；
- 流控：XON/XOFF；
- 流控：RTS/CTS。

另外验证：

- 1.5 位停止位是否被候选库和目标系统支持；
- 不支持的参数是否能在连接前被识别；
- 底层库是否会静默忽略不支持的参数；
- 实际打开参数是否与用户配置一致；
- Electron 和 VSCode 是否对相同配置产生一致行为；
- 参数变更后是否要求重新打开串口；
- 串口打开后修改配置对象是否会影响当前连接。

平台或驱动不支持的参数必须通过能力检测或连接错误反馈给上层，不得自动替换为其他值。

### 3.5 串口打开

验证以下打开场景：

- 使用有效配置正常打开；
- 使用不存在的端口打开；
- 端口已被其他程序占用；
- 当前用户没有访问权限；
- 配置参数不受支持；
- 打开过程中设备被拔出；
- 用户在打开过程中取消；
- 连续快速点击连接；
- 已连接时再次请求连接；
- 上一次关闭尚未完成时重新连接；
- 同一端口在 Electron 和其他程序之间产生竞争。

打开流程必须：

1. 先进入 connecting 状态；
2. 使用不可变的连接配置快照；
3. 防止重复打开；
4. 支持取消；
5. 将底层错误映射为结构化错误；
6. 失败后释放部分创建的资源；
7. 失败后返回 failed 或 disconnected 状态；
8. 保留用户配置；
9. 不启动通信请求队列；
10. 不创建遗留的 Reader、Writer、监听器或 Timer。

### 3.6 串口读取

验证底层串口数据事件能够被稳定转换为 Uint8Array。

必须覆盖：

- 一个事件收到完整响应；
- 一个响应拆分为多个事件；
- 多个响应数据连续到达；
- 单字节分片；
- 空数据；
- 大块数据；
- 接收噪声；
- 收到不完整帧后超时；
- 关闭过程中仍收到数据；
- 断开后出现迟到数据；
- 多次连接后监听器没有重复注册。

Node Serial Adapter 只负责传递字节数据，不负责：

- 解析功能码；
- 校验 CRC；
- 判断寄存器地址；
- 格式化 Data；
- 更新表格行；
- 执行重试。

这些职责分别属于协议层和通信会话层。

### 3.7 串口写入

验证以下写入场景：

- 写入完整 RTU 请求；
- 连续执行多次串行写入；
- 写入期间端口关闭；
- 写入期间设备拔出；
- 底层写入返回错误；
- drain 失败；
- 写入空字节数组；
- 未连接时写入；
- 断开后写入；
- 大量快速请求进入队列；
- 请求取消时写入已经开始；
- 重试时再次写入完整请求。

写入接口必须明确区分：

- 数据已提交给串口库；
- 数据已写入操作系统缓冲；
- drain 已完成；
- 设备已经响应。

不得把“本地写入调用成功”误认为“设备操作成功”。

传输层写入成功后，协议请求仍需等待并校验设备响应。

### 3.8 端口占用

验证端口已被其他程序占用时：

1. 连接失败；
2. 不进入已连接状态；
3. 返回可识别的 SERIAL_PORT_BUSY 或等价结构化错误；
4. UI 可以展示端口被占用的解决建议；
5. 用户关闭占用程序后可以直接重试；
6. 不需要重启 Mamep2026；
7. 失败后不保留无效句柄；
8. 失败后不启动轮询；
9. 失败后不清空寄存器表；
10. 失败后不丢失连接配置。

由于不同操作系统和驱动返回的原始错误不同，错误映射层应保留底层技术信息，同时向上层返回统一错误类别。

### 3.9 权限不足

验证：

- Linux 用户无串口访问权限；
- macOS 系统权限或设备权限限制；
- Windows 驱动或系统权限异常；
- VSCode 工作区信任限制；
- 沙箱或安全软件阻止访问。

错误处理应：

- 返回 SERIAL_PERMISSION_DENIED 或对应结构化错误；
- 提供平台适用的解决方向；
- 不把权限错误误报为端口不存在；
- 不自动提升权限；
- 不执行未经用户允许的系统配置修改；
- 保留底层错误码用于诊断。

### 3.10 设备拔出

连接成功后拔出设备，验证：

- 底层错误或关闭事件能够被捕获；
- 连接状态及时变为 interrupted 或 disconnected；
- 当前等待请求结束为失败；
- 尚未执行的请求被取消；
- 周期轮询停止；
- 不再发送新请求；
- 监听器被释放；
- 串口句柄被清理；
- UI 保持可操作；
- 寄存器表不被清空；
- Data 单元格内容保持不变；
- 重新插入设备后可以刷新端口列表；
- 用户可以重新连接；
- 不在用户未启用自动重连的情况下自动连接。

如果操作系统没有及时提供拔出事件，应通过读写错误和连接健康状态识别中断。

### 3.11 正常关闭

验证以下关闭场景：

- 用户主动断开；
- 应用窗口关闭；
- Electron 应用退出；
- VSCode 扩展停用；
- VSCode 重载窗口；
- 连接失败后的清理；
- 设备拔出后的清理；
- 读取等待期间关闭；
- 写入期间关闭；
- 重试等待期间关闭；
- 写后回读延迟期间关闭；
- 多次调用 close。

关闭操作必须幂等，并完成：

1. 禁止新请求进入；
2. 取消未执行请求；
3. 停止轮询；
4. 取消超时、重试和延迟；
5. 停止接收新的数据事件；
6. 移除监听器；
7. 等待或终止进行中的底层操作；
8. 关闭串口句柄；
9. 清理接收缓冲；
10. 将连接状态更新为 disconnected。

关闭失败时仍应尽可能清理本地引用，记录诊断错误，并避免 UI 永久停留在 disconnecting 状态。

### 3.12 重复连接与监听器泄漏

执行多轮连接和断开测试，例如连续执行 100 次：

- 枚举；
- 打开；
- 发送请求；
- 接收响应；
- 关闭；
- 再次打开。

验证：

- 数据监听器数量不持续增加；
- 错误监听器数量不持续增加；
- 每个响应只处理一次；
- 内存占用没有明显持续增长；
- 串口句柄能够重复释放和打开；
- 不出现重复日志；
- 不出现旧连接的数据更新新连接状态；
- 不出现 Node.js EventEmitter 监听器过多警告；
- 不遗留未取消的 Timer；
- 不遗留未完成 Promise。

每次连接创建新的 connectionId。旧连接产生的迟到事件不得影响新连接。

### 3.13 Electron 接入边界

Electron 使用 Node Serial Adapter 时必须满足：

- 串口逻辑只运行于 Main Process 或受控后台进程；
- Renderer 不直接导入串口库；
- Preload 只暴露白名单 API；
- IPC 请求和响应经过 Schema 校验；
- 端口枚举结果能够传递到 Renderer；
- 连接状态事件能够传递到 Renderer；
- 原始字节日志能够安全传递；
- Renderer 刷新时不会遗留失控连接；
- 窗口关闭时能释放串口；
- 应用退出时能释放串口；
- 打包后原生模块能够加载；
- 开发环境和生产包行为一致；
- macOS 签名或权限设置不会阻止串口使用；
- Linux 打包后能够访问系统串口。

Electron 宿主还必须满足：

- nodeIntegration 关闭；
- contextIsolation 开启；
- Renderer 无法访问任意 Node.js API；
- Renderer 无法传入任意模块名或任意系统命令；
- 串口错误经过 Main Process 映射后再发送到 UI。

### 3.14 VSCode 接入要求

VSCode Extension Host 必须满足：

- 扩展能够成功加载串口原生模块；
- 端口枚举可以执行；
- 串口可以打开；
- RTU 请求可以发送和接收；
- Webview 只通过类型化 RPC 请求串口操作；
- Webview 无法取得底层串口对象；
- VSCode 重载窗口时串口被释放；
- 扩展停用时串口被释放；
- Webview 关闭后连接策略符合设计；
- 工作区未受信任时能力限制符合设计；
- 扩展打包为 VSIX 后原生模块仍能加载；
- Windows、macOS 和 Linux 对应扩展包能够正确安装；
- VSCode 使用的 Node.js ABI 与原生模块兼容；
- 串口异常不会阻塞 Extension Host；
- 长时间轮询不会影响 VSCode 编辑器响应。

### 3.15 Electron 与 VSCode 共享边界

验证 Electron 和 VSCode 可以共享：

- SerialPortPort 接口；
- Node Serial Adapter 的业务无关部分；
- 串口配置模型；
- 错误映射；
- 字节事件模型；
- 资源释放逻辑；
- 测试用例；
- Fake Serial Transport；
- 能力描述。

不得强行共享：

- Electron IPC；
- VSCode Webview RPC；
- 应用生命周期代码；
- 打包配置；
- 原生模块二进制产物；
- Electron Main Process 初始化；
- VSCode Extension 激活代码。

共享源代码不等于共享已编译原生模块。Electron 和 VSCode 应针对各自运行环境分别安装、构建和打包原生依赖。

### 3.16 串口错误映射

底层错误必须映射到统一错误模型，至少覆盖：

- 端口不存在；
- 端口已占用；
- 权限不足；
- 参数不支持；
- 打开失败；
- 读取失败；
- 写入失败；
- drain 失败；
- 设备拔出；
- 连接已关闭；
- 操作取消；
- 未知串口错误。

错误映射不得只依赖完整错误字符串。

应综合使用：

- 错误类型；
- 错误码；
- 操作系统错误码；
- 底层库提供的属性；
- 必要时的受控字符串匹配。

无法识别的错误映射为通用串口错误，同时保留原始技术信息用于诊断。

### 3.17 能力检测

Node Serial Adapter 应提供串口能力描述，包括：

- 是否支持端口枚举；
- 支持的数据位；
- 支持的停止位；
- 支持的校验位；
- 支持的流控；
- 是否支持设备拔出事件；
- 是否提供 USB 元数据；
- 当前平台；
- 当前 Host；
- 当前串口库版本。

能力信息用于 UI 展示和配置校验，不得用于绕过真实打开结果。即使声明支持某参数，具体设备或驱动仍可能拒绝，连接流程必须处理实际失败。

### 3.18 性能与稳定性

验证：

- 枚举 100 个虚拟端口时界面仍可操作；
- 1000 次短报文读写不出现内存持续增长；
- 长时间周期轮询不阻塞 Electron Main Process；
- 长时间周期轮询不阻塞 VSCode Extension Host；
- 原始数据事件处理不会生成过多临时对象；
- 通信日志达到上限后内存保持稳定；
- 大量错误不会导致未处理 Promise；
- 连续超时和重试后仍可正常断开；
- 串口关闭后进程能够正常退出；
- 串口通信不在 Renderer 或 Webview UI 线程执行。

### 3.19 测试方式

Node Serial Adapter 采用三层测试。

#### 第一层：Fake Adapter 测试

使用 Fake Serial Transport 验证：

- 打开；
- 关闭；
- 读取；
- 写入；
- 超时；
- 取消；
- 设备拔出；
- 错误注入；
- 分片响应；
- 迟到响应；
- 重复连接。

#### 第二层：虚拟串口测试

使用操作系统支持的虚拟串口对验证：

- 实际端口枚举；
- 实际字节传输；
- 分片；
- 端口占用；
- 关闭；
- 重连；
- Electron 和 VSCode 原生模块加载。

虚拟串口仅用于验证操作系统和串口库集成，不能完全替代真实 USB 串口设备。

#### 第三层：真实设备测试

使用至少一种真实 USB 转串口设备和一个可控 Modbus RTU 设备验证：

- 03 功能码读取；
- 0x10 功能码写入；
- 不同波特率；
- 不同校验位；
- 超时；
- 重试；
- CRC 错误；
- 设备拔出；
- 串口占用；
- 长时间轮询；
- Electron 和 VSCode。

### 3.20 实现输出物

Node Serial Adapter 应产出：

- Node Serial Adapter 接口；
- Electron 串口接入包；
- VSCode 串口接入包；
- 各平台支持参数矩阵；
- 原生模块构建矩阵；
- 串口错误映射表；
- 资源释放测试记录；
- 连接与断开压力测试记录；
- 已知限制清单；
- 是否可以进入正式实现的结论。

未满足上述架构边界的实现不得进入生产代码。

### 3.21 通过标准

Node Serial Adapter 必须满足：

1. Electron 和 VSCode 均能枚举、打开、读写和关闭串口；
2. macOS 和 Linux 的目标端口路径能够正常处理；
3. 端口占用和权限不足能够被区分；
4. 设备拔出后应用保持可操作；
5. 断开后不再发送请求；
6. 重复连接不会造成监听器或句柄泄漏；
7. Renderer 和 Webview 无法直接访问串口库；
8. 串口库能够在目标 Electron 和 VSCode 环境打包；
9. 不支持的串口参数不会被静默接受；
10. 底层数据能够稳定转换为 Uint8Array；
11. 分片响应可以由上层通信会话正确组帧；
12. 串口错误能够映射为统一错误模型；
13. Node Serial Adapter 不包含 Modbus 业务逻辑；
14. Electron 和 VSCode 能够复用相同的端口抽象和主要测试；
15. 真实 Modbus RTU 设备可以完成 03 读取和 0x10 写入；
16. 长时间轮询不存在阻断性稳定问题。

## 4. 平台限制与验证边界

当前覆盖：

- Layer 1 注入式 Fake Serial Port：57 用例；
- Layer 2 Windows com0com COM4↔COM5：7 用例，覆盖真实枚举、9600/8N1、FC03/FC10、端口占用、关闭重连和原始字节双向透传；
- Windows x64 上 `serialport@13` 原生绑定构建与加载；
- 端口路径作为不透明字符串原样透传；
- 端口占用、权限不足、设备拔出、参数不支持等错误可映射为结构化错误；
- 100 轮连接、收发、关闭、重开无监听器累积；
- VSCode Extension Host 已通过真实宿主接线；
- Electron 串口走 Renderer Web Serial。

主要错误映射：

- `DisconnectedError` → `SERIAL_DEVICE_DISCONNECTED`；
- `ENOENT`、`ENXIO`、`ENODEV`、no such file/not found → `SERIAL_NOT_FOUND`；
- `EACCES`、`EPERM` → `SERIAL_PERMISSION_DENIED`；
- `EBUSY`、`EAGAIN`、Access denied/already open/in use → `SERIAL_PORT_IN_USE`；
- canceled → `SERIAL_CANCELLED`；
- unsupported/invalid baudRate → `SERIAL_PARAMETER_UNSUPPORTED`；
- 打开未知错误 → `SERIAL_OPEN_FAILED`；
- 读写未知错误 → `SERIAL_ERROR`，保留原始技术信息。

支持参数：

- 波特率：1200–115200 的标准档位；
- 数据位：7/8；
- 停止位：1/2；
- 校验：none/even/odd；
- 流控：OFF、RTS/CTS、XON/XOFF 的类型面已实现。

目标环境限制：

- macOS/Linux 的实际端口枚举和真实设备；
- 真实 USB 转串口设备的插拔、占用和长时间稳定性；
- 1.5 停止位与三类流控的实际驱动能力；
- Electron/VSCode 各自 ABI 下的生产打包原生模块；
- 大量端口枚举、长轮询和内存稳定性专项。

原生绑定必须按 Host 和 CPU 架构分别构建，不得把一套编译产物跨 Electron、VSCode 或平台复用。

---


