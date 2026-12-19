# ToDoList

> **标签说明**：`[feat]` 新功能 · `[bug]` 缺陷修复 · `[plugin]` 插件相关 · `[security]` 安全问题 · `[docs]` 文档/帮助内容 · `[refactor]` 架构/迁移/重构 · `[test]` 测试/端到端 · `[verify]` 真机/验证。

> **优先级说明**：待办事项按优先级从高到低排列，越靠前优先级越高。 优先处理安全风险、数据丢失和核心通信/编辑问题，再安排回归保障、正式版能力与体验完善，最后安排增强及探索功能；结合 PRD 的 P0–P3 范围，在相关事项中先完成前置依赖。安全事项同时考虑当前剩余工作是修复还是验证，不仅按历史扫描等级排序。缺少测试环境而只能等待外部条件的验证项置于清单末尾；后续重新排序时，在测试环境具备前不得因历史扫描等级或安全标签再移回前面。

> **持久化兼容门槛** 主程序正式发布 `1.0.0` 前，工作区、插件存储和插件安装包的 `schemaVersion` 均固定为数字 `0`，包内 `manifest.apiVersion` 固定为字符串 `"0.0"`。插件自身发布版本、宿主消息协议和恢复原文归档格式独立编号。 低于 `1.0.0` 时清除应用自存的历史工作区（v1–v11）及插件资产（v1–v7）；自 `1.0.0` 起保留其原文。外部导入文件和已有原文归档始终保留。 见[兼容性设计 §1.3](docs/architecture/quality/compatibility/兼容性.md#13-持久化兼容与迁移门槛)。

- [x] [refactor] **项目目录结构整理**：按职责归档共享包、工具和测试，已接入[目录和依赖检查](docs/DEVELOPMENT_GUIDE.md#目录和依赖检查)。

- [x] [refactor] **大的代码文件很多**：已按职责拆分超限文件和其中的长函数，接入[文件与函数行数检查](docs/DEVELOPMENT_GUIDE.md#文件与函数行数)。

- [ ] [refactor] **设计可组合的表格列实现**：剩余为统一列元数据和消费路径；[tableType 贡献 Schema](packages/plugin/plugin-api/src/contributions/builtin-contribution-points.ts) 的 columns 字符串列表尚不能描述渲染、校验与类型约束。建议先写设计及迁移步骤，定义 ColumnDefinition/TableDefinition，包含顺序、可见/可编辑、允许类型、单位/scale、宽度和默认值；再让领域校验、核心 UI 和插件贡献消费同一模型。先迁移四种核心表，保持 BOOL 和范围宽度规则；插件列经受控渲染协议提供，不注入任意 DOM。
- [ ] [feat] **支持字节序和字序配置**：待确认 P2 范围；[转换设计](docs/architecture/domain/data-conversion/转换设计.md) 仍规定固定大端。建议定义可组合的字节交换与 word 排列，表设默认、行可覆盖，所有解释先从原始 word 数组读取；切换只重新解释，不改原值。同步持久化迁移、撤销、导入导出、宽度校验和日志；用独立向量覆盖 32/64 位整数、float32 与多寄存器字符串，16 位维持默认行为。
- [ ] [feat] **确认多标签页连接复用的产品规则**：剩余为绑定期望配置、切表差异提示、插件独立连接权限及多协议共享同一连接的策略。建议在多连接设计中持久化 profile 引用而非运行时 connectionId，切表只切上下文；插件默认不能私自打开连接。明确同一物理通道多协议是否允许以及繁忙/跳过展示，不兼容路由应提示并拒绝，不能隐式重连；以 [会话设计](docs/architecture/application/communication/会话与连接.md) 为变更起点。
- [ ] [feat] **支持多活动连接**：待确认 P2 范围；[SessionHostCore](packages/application/application/src/session-host-core.ts) 仍只有单个活动 session，[当前调度设计](docs/architecture/application/communication/调度与轮询.md) 也以单连接为前提。建议新增应用层连接管理器，每个运行时 connectionId 独占会话、队列、取消域和事件流；先扩展 Host/IPC，再接共享 UI。运行时 ID 不写入公开项目文件；同一串口禁止重复占用。验收至少两个连接并行读写/轮询，断开或超时只影响对应连接。
- [ ] [feat] **支持每个标签页独立连接**：剩余为表与连接绑定；[RegisterSheet](packages/domain/domain/src/workspace/workspace-model.ts) 尚无连接引用。依赖多活动连接，建议持久化稳定的 connectionProfileId，在运行时解析到 connectionId；区分“当前表绑定”和“新表默认绑定”，离线或无绑定时门控通信。迁移旧表至原活动 profile；切表不重连、不重绑其他表，关闭表只取消该表任务。补齐两表异设备的请求、日志、Trace 和错误隔离。
- [ ] [feat] **支持每行独立从站地址**：待确认 P2 范围；[行模型](packages/domain/domain/src/workspace/workspace-model.ts) 尚无覆盖字段，[PRD](docs/ref/PRD.md) 当前范围明确不提供。建议增加可空 unitAddressOverride，由统一路由解析器先取行覆盖、再取表默认，并将来源写入日志；UI 区分继承与独立值。同步 Schema、IPC、剪贴板、撤销和读写/轮询/Trace 路由；批读不得跨不同最终目标合并，已入队快照不随默认值改变。
- [ ] [feat] **支持更细粒度的轮询调度**：待确认 P2 范围；[当前设计](docs/architecture/application/communication/调度与轮询.md) 明确固定间隔 0 且不提供 ALL Polling。建议确认后为 [PollingTarget](packages/application/communication/src/polling/polling-coordinator.ts) 增加周期、首次延迟和受限优先级，以单调时钟的 nextDueAt 调度，漏周期直接跳过；表/连接启停只作用于选定范围。补齐持久化迁移与待执行任务取消，保持同连接串行；覆盖后台恢复、超时、地址修改和取消，不补发积压周期。
- [ ] [plugin] **明确插件命令与轮询控制的边界**：尚无轮询控制 API；[PluginCommunicationApi](packages/plugin/plugin-api/src/communication/plugin-communication-api.ts) 只提供读写。建议先决定是否开放；若开放，新增独立权限和版本化 start/pause/stop/read-once 接口，由应用服务按 pluginId、连接和目标行持有可取消任务。启停/卸载撤销插件拥有的任务，不直接改 UI Store 或 Transport；未经授权不得影响用户轮询。
- [ ] [feat] **实现标签页分组**：未实现；[Workspace](packages/domain/domain/src/workspace/workspace-model.ts) 只保存平面 sheets。建议新增稳定 groupId、成员顺序及折叠状态，迁移旧表为未分组；UI 按模型渲染并自动展开活动表所在组。拖动与键盘移动共用命令和撤销路径；删除组时明确选择移出成员或连同成员删除，并与“同类型保留一张表”规则协调。
- [ ] [feat] **确认工作区交换格式的长期兼容策略**：剩余为兼容承诺周期（1.0.0 之前不承诺兼容，1.0.0 起的范围待定）、超大文件流式处理和可选压缩格式的决策。依据 [交换设计](docs/architecture/application/workspace/导入导出.md)，建议先确定真实文件规模与内存预算，再决定是否扩展；新格式统一解码到版本化模型，设解压/解析大小与取消上限，完成 Schema 校验、迁移和预览后才替换工作区。与寄存器 CSV 任务分开验收。
- [ ] [feat] **实现配置模板**：未实现；[工作区模型](packages/domain/domain/src/workspace/workspace-model.ts) 没有模板模型。建议在 workspace 包定义独立版本化配置投影，只提取表/行配置，排除连接授权、本机路径和运行值；待字节序、轮询字段确定后纳入对应 Schema。提供双语名称描述、保存/重命名/删除及新建/合并预览；相对地址须定义基址和越界规则，用户确认前不修改目标表。
- [ ] [feat] **补齐项目文件的依赖预览与完整配置交换**：剩余为分组、新配置字段、插件缺失/断链及逐项冲突预览；[当前导入界面](packages/presentation/ui/src/features/workspace/WorkspaceImportModal.tsx) 主要预览数量并确认整体覆盖。建议扩展既有 [工作区交换路径](packages/application/workspace/src/exchange.ts)，不另建重复格式；依赖分组、连接绑定等模型落定后增加迁移和非敏感配置投影，明确剔除绝对路径、临时连接 ID 和未声明插件状态。公开文件损坏检测与备份策略单独定义，不能把内部仓储备份等同于外部项目文件备份。
- [ ] [feat] **实现寄存器表 CSV 导入导出**：未实现；[导入导出设计](docs/architecture/application/workspace/导入导出.md) 尚未开放表 CSV。建议在 workspace 层定义列 Schema 与纯解析/序列化函数，UI 只编排文件选择、错误/冲突预览和确认提交；支持当前表或选中行，涵盖名称、地址、数据、类型、字节序、单位和备注。十进制/十六进制地址归一化，小数按明确格式解析；未知列警告，BOM 和引号转义完整，错误文件及取消预览不改变工作区。字节序、单位字段先随领域模型确定。
- [ ] [feat] **实现配置差异比较**：未实现；[workspace 包](packages/application/workspace/src/index.ts) 没有语义 diff/apply 服务。建议两侧先解析迁移为统一版本，再按表/行/连接配置匹配，明确跨文件 ID 不一致及重名时的配对规则；分别表示新增、删除、字段变化和顺序变化，忽略时间戳、运行值与本机信息。应用所选差异前检查当前版本是否变化，整组操作可撤销；依赖模板与项目配置模型。
- [ ] [feat] **实现 Trace CSV 导出**：剩余为结构化 CSV、范围选择与跨平台保存；[saveTrace](packages/presentation/ui/src/features/trace/TraceWindow.tsx) 仍通过 Blob 下载 JSON。建议冻结选定采样范围，再由纯序列化函数输出 BOM CSV，包含时间、序号、连接/表/行/请求 ID、地址、名称、原始值、格式化值及类型；文件名带时间戳，保存走 Host 文件接口。导出前提示设备数据敏感性；覆盖运行中、暂停及截断缓冲，正确转义逗号/引号/换行，取消保存不报错。
- [ ] [feat] **实现多寄存器数据曲线**：未实现；[TraceWindow](packages/presentation/ui/src/features/trace/TraceWindow.tsx) 没有曲线视图。依赖完整 Trace 样本，先确认核心/插件归属；建议建立独立曲线视图模型，支持多行选择、时间窗口、暂停视图和恢复追加，缺失数据画断点，截断、删行和断线显示明确状态。补齐深浅主题、键盘图例、缩放/平移及数据点读取；异常值不得导致坐标范围反复跳动。
- [ ] [feat] **实现 Register Dump**：未实现，属于 [PRD 增强/插件边界](docs/ref/PRD.md)。建议先确认承载位置，再建立一次性快照用例，通过 Host 受控读取并收集成功与失败项；记录连接名称、表/行身份、时间、Unit ID、地址、原始值及类型。快照与实时表分离，支持取消、版本化文件重载及 CSV；断线后只读保留，不继续采集。
- [ ] [feat] **实现 Register Sequence**：未实现，属于 [PRD 增强/插件边界](docs/ref/PRD.md)。建议先定义版本化步骤 Schema，再建立应用层状态机，通过 Host 执行读/写/等待/有限重复；Pause 保留步骤位置，Stop 取消等待和后续请求。写步骤只由用户主动启动，不自动重放已发出的写入；每步关联 requestId，明确失败停止/继续、最大步数/重复次数及总时长上限，支持保存与导入导出。
- [ ] [feat] **实现可持久化自定义快捷键重绑**：剩余为覆盖配置和编辑界面；[shortcuts](packages/presentation/ui/src/shared/keyboard/shortcuts.ts) 仍为静态注册表。建议在 Preferences 增加版本化 override，缺省沿用默认，显式空值表示禁用；统一解析后的绑定供按钮提示、全局/表格分发及帮助使用。保存前检测组合冲突和系统保留键，提供恢复默认与迁移；输入框、Modal/Drawer 的守卫不变。
- [ ] [feat] **确认并实现诊断包导出**：未实现；[日志设计](docs/architecture/application/logging/日志.md) 只给出可选独立能力。建议先确认产品范围，再定义白名单导出 DTO：应用/平台/Schema 版本、插件摘要、能力和脱敏错误分类；不直接序列化错误对象或工作区。设备地址、原始报文、寄存器值、IP 和用户路径默认排除；先预览并由用户确认，再经 Host 保存。补敏感字段泄漏与取消/失败检查，导出不改变通信状态。
- [ ] [feat] **实现系统通知与通知中心**：未实现；[能力模型](packages/domain/domain/src/connection/capabilities.ts) 和共享 Host 尚无通知端口。建议先定义用户偏好、事件级别、去重键与频率上限，再提供浏览器授权、Electron/VSCode 宿主适配和 UI 中心；Android 维持不支持系统通知。按用户选择通知长任务、断线及关键错误，拒绝权限后不反复请求；消息不含报文、寄存器值或设备标识，点击只能定位受控 UI。
- [ ] [feat] **确认长期 Trace 的历史存储与总资源预算**：剩余为跨窗口总预算、长期历史、降采样、流式留存与核心/插件归属。依据 [Trace 设计](docs/architecture/application/trace/轨迹追踪.md)，建议先定义最大并发会话、总样本/字节数、保留期和磁盘预算；超限停止或按明确策略淘汰，并显示断线/缺失/截断。普通 CSV 与曲线分别由对应任务实现，本项只增加长期存储策略。
- [ ] [feat] **增加 Android BLE UART 与经典蓝牙 SPP 传输**：未实现；[原生桥白名单](packages/platform/platform-android/src/bridge/bridge-contract.ts) 没有蓝牙方法。建议分别定义 BLE profile（设备、服务 UUID、特征、分片参数）和 SPP profile，明确权限、配对与重连边界并提供迁移；原生适配器只输出受控字节流，继续交给共享 Transport/会话。覆盖拒绝授权、断线、取消、重连及资源释放；没有对应能力时不暴露可用入口。
- [ ] [feat] **实现设备描述文件**：未实现，属于 [PRD 探索范围](docs/ref/PRD.md)。建议定义独立、无可执行代码的版本化 Schema，包含设备标识、连接模板、地址空间、寄存器映射、类型、字节序、权限、单位和手册引用；先完成依赖的类型/模板契约。导入预览重复地址、插件缺失和更新冲突，确认后应用；保留未知扩展字段，拒绝未知高版本，不泄露路径/授权信息或覆盖用户备注。
- [ ] [feat] **实现多设备并行监控**：未实现，依赖多活动连接、表绑定及分范围轮询。按 [PRD 探索范围](docs/ref/PRD.md) 先确认研发调试用途；建议只新增设备总览与操作编排，复用各连接队列，显示状态、最后成功时间、错误和数据年龄。启动/暂停/停止按设备作用，故障不阻塞其他连接；停止总览时取消其拥有的任务，不能连带停止用户单独开启的轮询。
- [ ] [refactor] [verify] **Android 端完全禁用 ToolTip**：新增。Android 触屏交互不应挂载或触发任何 Tooltip，需在共享 UI 中引入平台感知的全局禁用机制，确保 Android 下不渲染 Tooltip 节点、不注册悬停/焦点触发，也不保留不可见的热区。原有通过 Tooltip 承载的校验错误、禁用原因和状态说明必须改为 Android 可见的内联提示或等价可访问反馈；覆盖 Android WebView 真机/E2E 路径与组件测试，避免仅靠 CSS 隐藏或跳过测试制造假禁用。
