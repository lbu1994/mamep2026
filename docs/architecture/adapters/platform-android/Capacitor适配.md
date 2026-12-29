# Android 传输与文件适配

## 1. Capacitor 传输适配（Android）

Android 端不使用 Node 串口/TCP 库，而是经 Capacitor 原生插件提供字节流。

Android 是独立的第四平台，不是浏览器能力矩阵的变体。它拥有独立
`androidCapabilities`、`--mode android` 构建产物和 `AndroidAppHost`。浏览器
直接 Modbus TCP 仍为不支持；Android TCP 由原生 socket 适配器提供。

Capacitor 使用安全 WebView 上下文，Web 资源目录指向 Android 专用构建产物。
应用标识为 `com.mamep2026.app`、名称为 `Mamep2026`；修改应用标识会影响升级、
签名、数据目录和发布渠道，必须作为独立决策处理，并按[持久化兼容与迁移门槛](../../quality/compatibility/兼容性.md#13-持久化兼容与迁移门槛)评估数据目录影响。

Modbus 会话留在 WebView 的共享 JS 层，复用 `RtuSessionHost` /
`TcpSessionHost`、调度器、分帧、超时、重试和日志。原生层只搬运字节、管理
socket/USB 生命周期和权限，不得实现功能码、CRC、调度或 Modbus 业务规则。
因此接缝保持在 `TransportPort` 字节流，而不是 `readHoldingRegisters` 一类
功能码方法。

原生插件保留在 `apps/android` 内部，由 `packages/platform/platform-android` 提供 JS 侧封装；
不创建独立的 Capacitor 插件包。该边界避免 pnpm 符号链接和 Capacitor 插件自动发现带来的
构建耦合，同时仍由能力矩阵和 Host 隔离平台差异。

职责：

1. 打开/关闭 USB 串口（USB Host + `USB_PERMISSION` 授权）与 TCP socket；
2. 字节写入（base64 经桥传递）；
3. 原生侧按短暂空闲窗口聚合入站字节，避免每个分片单独触发事件；
4. 设备拔出 / socket 断开 / 权限拒绝的结构化错误映射；
5. 枚举可用的 USB 串口设备（`serialPorts: "enumerated"`）；
6. 不实现 Modbus 帧语义、不实现超时重试与调度。

当前传输矩阵：

| 传输 | 原生承载 | 共享层职责 |
| --- | --- | --- |
| Modbus TCP | `java.net.Socket` + 原生读取线程 | MBAP、事务关联、请求调度、超时重试 |
| USB-RS485 | `usb-serial-for-android` + USB Host 权限 | RTU 组帧、CRC、响应校验与调度 |

BLE UART 与经典蓝牙 SPP 不属于当前已交付传输。BLE 需要在连接 profile 中增加
设备地址、服务/GATT 特征等持久字段并单独迁移；经典 SPP 需要新的原生适配。
两者都必须继续以字节流接入同一 `TransportPort`，不得在蓝牙侧复制 Modbus
业务。

USB 串口支持设备枚举、连接时请求权限、参数透传和 detach 错误映射。驱动不支持
的流控或链路参数必须在打开前拒绝，不得静默忽略。设备拔出转换为结构化断开错误，
不自动重连。原生入站数据聚合为有界字节块，再以 base64 通过桥传递；读线程和权限
请求必须由关闭路径释放。

### USB 接收聚合

**Base behavior**：每次输入都向可增长缓冲追加数据，并重置 10ms 空闲回调。
持续输入可以一直推迟投递，导致原生缓冲持续增长。

**Current behavior**：[UsbReceiveAggregator](../../../../apps/android/android/app/src/main/java/com/mamep2026/app/UsbReceiveAggregator.kt)
为每次连接持有固定 4096 字节缓冲。达到容量立即投递；单次输入超过容量时按顺序
拆分，不丢弃或重排字节。非空缓冲在最近输入后 10ms 或首字节后 50ms 到期，取较早者。
新输入只能推迟空闲期限，不能推迟该批首字节的期限。计时采用单调 uptime；
Handler 调度延迟可能推迟实际回调执行，后续输入也检查期限并投递到期数据。

聚合器最多保留一个待执行回调。投递与关闭使用同一实例锁；关闭等待正在执行的
投递返回，再丢弃剩余字节、取消回调并拒绝旧读线程输入。已提交给 Capacitor 的事件
无法撤回。[原生插件](../../../../apps/android/android/app/src/main/java/com/mamep2026/app/MamepTransportPlugin.kt)
在主动断开、设备拔出、读线程错误、切换传输和宿主销毁时关闭聚合器；每个新连接
创建独立实例，旧实例的错误回调不能关闭新连接。

容量限制只覆盖原生聚合缓冲，不声明 USB 驱动、Capacitor 或 WebView 队列的总内存上限。
字节块边界不代表协议帧边界；原生层不加入 Modbus、CRC、请求超时或重试语义。

当前无可用测试环境，缺少已授权 Android 真机及可执行持续输入、物理拔插的 USB
串口对端，接收聚合与拔插专项暂不进行测试验证；架构结论不代表上述真机用例已通过。

桥契约采用与 HostMessage v0 相同的安全姿态：版本化信封 + Zod 校验 + 方法白名单（`packages/platform/platform-android/src/bridge/bridge-contract.ts`）。

超时从 `transport.write()` resolve 后开始计时，Capacitor 桥的往返延迟也计入预算。
Android composition root 因而使用 300 ms / 2 次的本平台默认值，不修改全局
`defaultConfig`。若未来桥接开销仍不足，退路是将**帧解析**下沉为
`exchange(bytes) → bytes`，在 JS 侧合成 `TransportPort` 事件；因接缝保持在
字节流，上层会话、调度和协议语义无需改写。

## 2. SAF 文本文件通道

**Base behavior**：`AndroidAppHost.openTextFile()` 和 `saveTextFile()` 直接返回能力错误。

**Current behavior**：Android 装配入口注入独立的 `MamepFiles` 文件桥。共享界面仍以
`workspaceImport`、`workspaceExport`、`logExport` 控制入口；当前三个能力位均为
`unsupported`。文件桥存在不意味着界面自动开放能力。

实现分工：

- [file-bridge-contract.ts](../../../../packages/platform/platform-android/src/bridge/file-bridge-contract.ts)
  定义版本 `1`、方法白名单和严格请求/响应 Schema；
- [AndroidTextFileHost](../../../../packages/platform/platform-android/src/transport/android-text-file-host.ts)
  校验入参、响应和 UTF-8 字节预算，转换结构化错误；
- [MamepFilesPlugin](../../../../apps/android/android/app/src/main/java/com/mamep2026/app/MamepFilesPlugin.kt)
  通过 SAF 弹出系统选择器，在单独线程执行文件 I/O；
- [TextFileIo](../../../../apps/android/android/app/src/main/java/com/mamep2026/app/TextFileIo.kt)
  执行有界读取和严格 UTF-8 编解码；工作区解析、迁移和导入确认仍由共享层负责。

| 方法 | 请求 | 成功响应 |
| --- | --- | --- |
| `openTextFile` | `{ version: 0, suggestedName?: string }` | `{ version: 0, content: string \| null }` |
| `saveTextFile` | `{ version: 0, suggestedName: string, content: string, mimeType: string }` | `{ version: 0, saved: boolean, filePath: null }` |

文件选择遵循 [Android SAF 契约](https://developer.android.com/training/data-storage/shared/documents-files)。
打开使用 `ACTION_OPEN_DOCUMENT` 与 `CATEGORY_OPENABLE`。为兼容将 JSON 标记为二进制的
文件提供方，选择器允许任意 MIME；读取后必须通过严格 UTF-8 校验，工作区内容再经过现有
导入预览流程。打开请求的 `suggestedName` 仅作兼容性校验，不限定用户选择或指定初始 URI。
取消返回 `content: null`，空文件返回空字符串，读取失败不得返回部分文本。

保存使用 `ACTION_CREATE_DOCUMENT`，仅接受 `application/json`、`text/csv`、`text/plain`。
JS 适配层移除 MIME 中的 `charset` 等参数；实际编码固定为 UTF-8，保留 BOM、换行和正文。
Trace 的 `.mtrace` 历史和 `.mview` 视图以 `text/plain` 经过文件桥。原生层在打开保存选择器时
分别指定 `application/vnd.mamep.mtrace` 和 `application/vnd.mamep.mview`，避免系统在文件名后
追加 `.txt`。这一步只影响系统选择器，文件桥的输入校验和文件内容保持不变。
文件名最多 255 个 UTF-16 代码单元，不允许路径分隔符、控制字符、空白名称或 `.`、`..`。
系统选择器处理重名，不通过路径覆盖已有文件。只有写入、flush、关闭流和描述符全部成功后，
才返回 `saved: true`；取消返回 `saved: false`。

每个文件最多 16 MiB UTF-8 字节，JS 和原生均检查。原生流按 8192 字节块读取，超过上限时
最多额外读取一个字节即拒绝，不依赖文件提供方上报的长度。预算是文件大小上限，不是跨桥
JSON、编码副本或 WebView 的总内存上限。单个宿主/原生插件最多有一个文件操作；选择器或
I/O 尚未结束时，新操作返回 `FILE_BUSY`，不排队打开第二个选择器。

取消选择属于正常结果；权限拒绝为 `FILE_PERMISSION_DENIED`，无选择器或插件不可用为
`FILE_PICKER_UNAVAILABLE`，I/O 失败为 `FILE_IO_FAILED`，超限为 `FILE_TOO_LARGE`，编码
错误为 `FILE_ENCODING_INVALID`。JS 请求/回包校验失败分别为 `FILE_REQUEST_INVALID` /
`FILE_RESPONSE_INVALID`。错误不包含文件正文、提供方异常原文或 URI。

宿主释放后拒绝新请求并丢弃迟到结果；已提交的原生文件操作可能继续完成，不自动重试。
原生插件销毁时拒绝未完成调用、取消描述符打开、关闭活动流并停止执行器。进程重建后的
旧选择结果不得恢复执行写入。保存失败或销毁时，已创建的文件可能为空或包含部分字节；
不报告保存成功，也不自动删除用户选中的文档。

URI 只留在原生回调，不接受来自 JS 的路径或 URI，不申请持久 URI 授权，不提供目录访问。
此通道不依赖 Capacitor Filesystem，不增加通用存储权限，不改变 IndexedDB 工作区持久化。
分享属于独立动作，本通道不自动分享文件。

## 3. 桥性能与正式实现结论

真机测量结果（vivo V2303A / Android 16 / WebView 151，200 次采样）：

- 纯桥 ping p50 约 1.1 ms、p99 约 1.5 ms；
- 原生向 JS 投递数据 p50 约 0.9 ms、p99 约 1.9 ms；
- 写入完成到收到字节 p50 约 2.0 ms、p99 约 3.3 ms；
- 相对默认请求超时只占很小比例，Capacitor 桥不是通信瓶颈。

因此帧解析、Modbus 语义、超时、重试和调度继续留在共享 JS 层，不因平台差异复制协议实现。

USB-RS485 使用 `usb-serial-for-android` 3.11.0：

- 通过 USB Host 权限打开设备；
- 支持端口枚举、读写、流控和错误映射；
- 读侧由 `SerialInputOutputManager` 配合空闲窗口聚合；
- 不支持的参数在发送前拒绝；
- 设备拔出、权限拒绝和端口占用转换为结构化错误。

Android 构建固定 JDK 17/21 与对应 Gradle；调试和发布构建都先构建插件产物并执行 Capacitor sync。

---

---


