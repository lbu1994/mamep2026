# 寄存器表 CSV 导入导出

## 1. 用途与边界

**基础行为**　系统剪贴板可传递选中的主行。[工作区 JSON](导入导出.md) 在确认后替换整个工作区。

**当前行为**　[表格菜单](../../../../packages/presentation/ui/src/features/register-table/hooks/useEditMenu.tsx)
提供独立的 CSV 文件交换。导出整张表，导入只影响一张表。用户可整理寄存器清单、
共享表格配置或分析当前读数。文件不包含连接、轮询状态、列宽、列顺序或地址变换。
地址是用户地址，未应用发送前的地址变换。文件可包含设备数据，用户自行选择保存位置。

仅支持 UTF-8 的 `.csv` 文件。导出带 BOM，以英文逗号分列，以 CRLF 分隔记录。
导入允许无 BOM 及 LF。含逗号、双引号或换行的字段用双引号包裹，字段内的每个双引号写两次。
主行空行保留，最后一个记录终止符不增加空行。小数点使用英文句点。
文件以实际文本为准，不支持 XLSX，不为电子表格软件添加公式或格式前缀。

## 2. 简洁模式与完整模式

[序列化服务](../../../../packages/application/register-table/src/register-csv/serialize.ts)
读取点击确认导出时的表格快照。两种模式都保留表格顺序、重复地址及空行。
搜索、选择、展开及折叠不改变导出范围。表名经文件名清洗后附加 `.csv`。

### 2.1 简洁模式（默认）

每个主行产生一条记录。表格采用十六进制显示时，地址列改为 `Address(HEX)`。

```csv
Name,Address(DEC),Data,Type,Comment
Current,100,12.3,unsigned-0.1,电流
Power,101-102,1.5,float32,功率
,,,hex,
```

### 2.2 完整模式

```csv
#Format,Mamep Register Table
#Version,1
#TableName,Motor
#TableType,holding-register
#SlaveAddress,1
#AddressRadix,hex
#WriteVerify,delayed
#WriteVerifyDelayMs,200

GroupID,RowType,Name,Address(HEX),Bit,Data,Type,Comment
1,Register,Power,0065-0066,,1.5,float32,功率
1,Word,High,0065,,3FC0,hex,高字
1,Word,Low,0066,,0000,hex,低字
```

首条记录的 `#Format` 标识完整模式。`#Version` 固定为 `1`，独立于工作区版本。
`#TableType` 仅记录来源。新建表使用当前表类型和地址布局，预填可修改的表名，
恢复有效的从站地址（0～255）、进制（`dec` 或 `hex`）及写后回读配置。
标量插件表固定使用十六进制。`#WriteVerify` 支持 `off`、`immediate` 和 `delayed`。
仅延迟回读使用 `#WriteVerifyDelayMs`，允许 100、200、500 ms。
非法配置不生效，预览给出提示。没有表名时优先使用文件名去掉扩展名，留空时沿用新表命名规则。

- `GroupID` 从 1 开始分配，仅在当前文件中关联主行和子行。导入按主行出现顺序排列，同组记录可以不相邻。
- `Register` 保存主行。范围内每个寄存器产生一条 `Word`，按起始地址和表格步长确定位置。插件标量不派生 Word。
- 每个支持位明细的 Binary 寄存器产生 16 条 `Bit`，按 15 到 0 输出。位号与寄存器地址共同定位该位。
- 导入先确定所有主行，再处理 Word 和 Bit。保留有效的子行名称、备注以及 Word 类型。
  子行 Data 仅供查看。主行值决定所有子行的读数，非空子行值不一致时预览告警。

## 3. 按目标表解析

[解析服务](../../../../packages/application/register-table/src/register-csv/format.ts)
匹配当前表支持的数据列，忽略列名大小写和首尾空格，不要求固定列顺序。
插件隐藏列及未知列不参与赋值。缺列按新行默认值处理。层级字段独立解析。

| 字段 | 处理规则 |
| --- | --- |
| Name、Comment | 保留字段文本，缺省为空 |
| Address | 整列优先级为 `Address(DEC)`、`Address(HEX)`、`Address`。前两列固定进制，最后一列使用目标表进制。选中列缺值或非法时不回退 |
| Type | 使用现有类型 ID，倍率包含在 ID 中，例如 `signed-0.1`。不支持或宽度不匹配时使用目标表默认类型 |
| Data | 按最终类型解析显示文本，生成规范文本与原始值。空值或非法值留空，不填零 |

[导入分析](../../../../packages/application/register-table/src/register-csv/prepare.ts)
先解析地址和范围，校验类型，再转换 Data。非法地址留空。每个字段单独处理。
[层级恢复](../../../../packages/application/register-table/src/register-csv/children.ts)
忽略未知行类型、孤立子行、越界地址和非法位号。重复子行保留第一条合法记录。
缺少的子行使用默认配置。缺少组号的主行独立导入。组号重复的主行全部保留，
该组归属不明确的子行全部忽略。

文件上限为 16 MiB。单行最多 65,536 个寄存器，所有表合计最多 100,000 个展开行。
解析阶段限制记录及单元格总数，创建子行前检查范围，提交时再次检查整个工作区。
无有效数据列、有效列重名、没有可导入的主行、引号或字段结构错误、编码非法、
不支持的版本及超限均阻止提交。预览汇总异常总数并显示前 100 条的记录号、字段和处置结果。

## 4. 确认与状态更新

[导入预览](../../../../packages/presentation/ui/src/features/register-table/csv/ImportPreview.tsx)
始终要求确认，取消或文件失败不改变工作区。
[界面文件任务](../../../../packages/presentation/ui/src/features/register-table/csv/run-csv-task.ts)
分段解析记录、生成候选行及输出文本。用户取消或切换目标后，任务在下一段开始前停止，
迟到的文件结果不再更新预览。宿主已接管的保存操作由系统文件对话框控制。

| 方式 | 确认结果 |
| --- | --- |
| 新建（默认） | 使用当前表类型，新表仅包含导入行，地址变换关闭，激活新表 |
| 追加 | 添加到当前表末尾 |
| 插入 | 添加到最后选中主行的上方，无选择时禁用 |
| 替换 | 提示覆盖风险，确认后替换全部行 |

后三种方式保留目标表的表级配置，包括地址变换。
[状态更新](../../../../packages/presentation/ui/src/state/slices/register-csv.ts)
检查目标工作区、活动表、插件、行顺序及插入位置。目标失效时放弃提交或刷新预览。
每次导入分配新行 ID，将轮询选择初始化为关闭。确认一次产生一条可撤销记录并触发正常自动保存。
导入不连接设备，不启动轮询，不向设备发送读写请求。
