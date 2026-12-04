# VSCode 平台适配

## 1. VSCode 持久化

**Base behavior**：`VscodeAppHost` 使用 Webview IndexedDB，Extension Host 拒绝工作区仓储请求。

**Current behavior**：[Webview 仓储](../../../../apps/web/src/vscode-workspace-repository.ts)
通过现有 HostMessage v2 调用
[宿主仓储](../../../../apps/vscode-extension/src/workspace-repository.ts)。
打开文件夹或 `.code-workspace` 时使用 `workspaceState`；空窗口使用 `globalState`。
多根工作区共用该 VSCode 工作区的状态，不自动选择其中一个文件夹。
状态键为 `mamep2026.workspace.v1`，记录包含 `storageVersion: 1`、主快照、备份、
共享文件绑定和本地字段。未绑定文件时，完整工作区存入状态仓储。

### 1.1 共享文件与本地字段

用户通过命令选择共享文件后，宿主组合两部分数据返回完整领域工作区：

| 保存位置 | 内容 |
| --- | --- |
| 共享文件 | 工作区 ID、名称、创建/更新时间、表及其顺序和打开状态、寄存器行、数据、备注、表级协议配置、默认名称计数、迁移历史 |
| VSCode 状态 | `activeSheetId`、`activeConnectionProfileId`、`connectionProfiles`、`pollingSettings`、`panelLayout`、`preferences`、`pluginStates`、按 `sheetId` 保存的列宽与列顺序 |

共享文件结构为 `{ storageVersion: 1, workspace: { ...共享字段 } }`。
`workspace.schemaVersion` 继续使用现有领域版本号，迁移链的启用条件见[持久化兼容与迁移门槛](../../quality/compatibility/兼容性.md#13-持久化兼容与迁移门槛)；该文件不等同于 Settings 中完整工作区导入导出的交换文件。
宿主读取后补入本地字段，并执行完整工作区校验。其他机器没有列布局时使用默认布局；
原活动表不存在时选择第一个打开的表。共享文件中的本地字段不能覆盖 VSCode 状态，
也不能提供插件授权。恢复行的 WP 选择和 Trace 窗口标记仍由既有工作区加载规则清空。

### 1.2 选择与切换

[原生命令](../../../../apps/vscode-extension/src/workspace-commands.ts)提供：

- `mamep2026.workspace.createShared`：把当前工作区的共享部分写入新文件并绑定；已存在的目标拒绝覆盖。
- `mamep2026.workspace.openShared`：校验用户选定的共享文件，确认后采用其表和备注，保留当前本地字段。
- `mamep2026.workspace.useState`：组合当前文件与本地字段，保存回状态仓储后解除绑定；保留共享文件。

切换前要求主面板已关闭，避免旧 Webview 自动保存写入新目标。命令在文件选择和确认之后
再次检查面板状态。用户取消不改变绑定。打开的共享文件无效或不存在时不替换当前绑定。
文件路径只由宿主原生对话框提供，Webview 请求不接受路径。
目前只接受 Extension Host 文件系统的 `file` URI；不提供任意 URI 文件提供器适配。
未受信任的 VSCode 工作区不能绑定或读取共享文件；状态仓储仍可使用。
恢复和切换存储均不连接设备、不启动轮询、不发送写请求。

### 1.3 旧 IndexedDB 迁移

> **历史迁移**：本节描述 1.0.0 之前已实现的旧 IndexedDB 迁移，不作为新增迁移的依据。

宿主状态键不存在时，`workspace-load` 返回 `migrationRequired: true`。
Webview 只读取得 `mamep2026/kv` 中 `workspace`、`workspace-backup` 的原始记录，
以 JSON 文本通过同一请求的 `legacy` 字段提交。宿主确认目标仍不存在后执行校验和迁移。
有效主记录使用当前 Schema 保存；坏主记录和备份原文进入确认恢复流程。
两个旧键均不存在时才建立默认工作区。IndexedDB 读取失败或宿主保存失败时返回错误，
不把失败解释为空工作区；未完成加载前宿主拒绝保存。
目标已存在时忽略旧快照，不覆盖新数据；显式重置后保留状态键，避免再次导入旧副本。
迁移不删除或改写旧 IndexedDB 数据。

### 1.4 保存、冲突与失败

仓储串行执行操作，最多接受 32 个等待或执行中的操作。保存前校验完整工作区。
状态仓储保存主快照及上一份主快照。绑定文件时，先保存共享内容，再保存本地字段；
本地状态写入失败会报告共享文件已保存、但本地设置未保存，后续可重试。

[文件端口](../../../../apps/vscode-extension/src/workspace-files.ts)以读取到的完整字节作为版本，
保存前比较原内容。文件变化或被删除时返回 `PERSISTENCE_CONFLICT`，保留当前内存编辑，
宿主通知要求用户先从 Settings 导出需要保留的内容，再关闭并重新打开面板。
连续相同失败不重复弹出通知；成功操作后允许报告新失败。应用不会自动合并或覆盖外部编辑。
同路径的 Mamep 窗口通过独占 `.mamep-lock` 文件互斥；备份写入后再次检查主文件。
写入使用同目录临时文件和重命名，不先删除目标文件；修改共享内容时保留 `.bak`。
仅修改本地设置时不重写共享主文件或轮转其备份。

锁只协调使用相同路径和锁规则的写入者。第三方编辑器不受该锁控制，第二次比较与重命名
之间仍有短暂竞态窗口，不承诺通用文件系统的条件写入。残留锁会阻止保存，不自动抢占或删除。
失败时不宣称保存成功，不静默切换至另一后端。

### 1.5 损坏恢复

已绑定文件损坏，或主数据缺失但备份仍存在时，仓储先在 VSCode 状态中保存版本化原文归档，
文件原文用 Base64 保留全部字节，归档同时保留本地状态。有效备份只提供摘要，界面显示未保存
的临时默认工作区，确认前禁止自动保存和备份轮转。归档失败时仍禁止恢复及重置，可导出已读原文。

确认恢复前重新检查主数据、归档及备份；变化时拒绝恢复。恢复成功后复用现有界面流程清除
旧待保存任务并载入备份。无有效备份时可在原文已归档的前提下显式重置。
绑定状态下重置写入有效的空共享文件，成功后清除其备份，保留文件绑定和原文归档。
普通状态记录的主数据遵循相同恢复流程；宿主状态外层版本或结构损坏时直接报错并保留原记录。


## 2. VSCode Webview RPC

要求：

- Webview 使用严格 CSP；
- 资源使用 Webview 安全 URI；
- 使用 nonce；
- 不启用不需要的权限；
- 所有消息由 Extension Host 校验；
- 工作区未受信任时限制高风险能力；
- Webview 销毁时取消订阅；
- Extension 停用时释放连接；
- 不把任意文件系统能力暴露给 Webview；
- 插件能力由 Extension Host 控制。

---


