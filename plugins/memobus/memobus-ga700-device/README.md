# memobus-ga700-device 插件：安川 GA700 变频器设备描述

纯声明式**设备描述文件插件**（无运行时代码、无权限、不发起通信）。把安川 GA700
高性能型变频器的 MEMOBUS/Modbus 保持寄存器字典注册到 Mamep2026 的设备描述功能中，
供表格关联、地址/名称补全、Register Browser 和 Device Manager 使用。

- 插件 ID：`memobus-ga700-device`
- 插件显示名：`Yaskawa GA700 Inverter (MEMOBUS)`
- 设备身份：`publisher: "yaskawa"`、`id: "ga700"`、`version: "1.44.1"`
- 资源：`ga700.device.json`（`contributes.deviceDescriptions` 唯一来源）
- 数据来源：`C:\1_Project\pait_spec_gen\CN_GA700` 下的中文技术手册与补充说明 Markdown；
  英文名称/说明来自安川英文技术手册 **SIEP C710617 06E**（用户提供的 PDF），缺失条目由
  中文翻译补全（详见 [docs/数据来源与映射规则.md](docs/数据来源与映射规则.md)）
- 安装方式：**手动安装** `pnpm build:plugins` 生成的 `release/manifest.json`

> 本插件只提供设备定义参考。设备声明的类型、倍率、范围、默认值、枚举和说明都是
> 调试参考资料，不限制调试写入，也不自动改变连接、从站地址、协议或地址变换。

---

## 文件用途

| 文件 | 用途 |
| --- | --- |
| `manifest.json` | 插件清单：声明 `deviceDescriptions` 资源，无代码、无权限 |
| `ga700.device.json` | 生成的设备描述文件（约 2.70 MiB；`memobus` 空间 1,339 条 + `memobus-parameter` 空间 1,253 条，中/英双语元数据） |
| `scripts/source.mjs` | 读取 md 源、HTML 表格解析、受限 Markdown 转换 |
| `scripts/metadata.mjs` | 控制模式前缀、量程/倍率/单位、枚举、监视单位推导 |
| `scripts/device-entries.mjs` | 参数/通信表解析、去重校正、分类与寄存器构建 |
| `scripts/localize.mjs` | 名称/说明/枚举/Bit 的多语言组装 |
| `scripts/i18n/en-US.json` | 内置英文本地化词典（按寄存器 ID/分类 ID/枚举键/Bit 位映射） |
| `scripts/build-device.mjs` | 主流程：合并第 11/12 章与补充资料、生成文档和分类 |
| `scripts/generate-device.mjs` | 命令行入口（`--source`、可选 `--output`） |
| `docs/数据来源与映射规则.md` | 数据范围、映射规则、校正项与已知限制 |
| `tests/integration/` | 基于真实包校验/注册表/设备索引/表格绑定的集成测试 |
| `tests/e2e/web/` | Playwright E2E（宿主 E2E 配置自动发现） |
| `release/` | `pnpm build:plugins` 产物（gitignore，不提交） |

## 数据范围

| 范围 | 数量 | 说明 |
| --- | --- | --- |
| 参数 | 1,049 | 主手册 1,013 + 5 份补充新增 36 |
| U 监视 | 204 | 主手册 191 + 补充新增 13（U1~U6、U8、Ud） |
| 通信指令/监视数据 | 86 | 表 6.15 指令 21 + 表 6.16 监视 65 |
| **寄存器总数** | **1,339** | 全部位于 `memobus` 地址空间，适用于 `holding-register` 表与 `memobus-reg-non-contiguous-rw:holding-register` 表 |
| 新编号地址空间 | 1,253 | `memobus-parameter` 空间：参数 1,049 + U 监视 204；86 条通信寄存器无参数号，不收录 |
| 内嵌文档 | 781 | 776 个寄存器文档 + 5 份补充说明全文 |

**地址空间与适用表类型**：

- `memobus`（1,339 条）：旧 MEMOBUS 寄存器号，适用于核心 `holding-register` 表与
  `memobus-reg-non-contiguous-rw:holding-register` 表（后者需安装
  `memobus-reg-non-contiguous-rw` 插件）。
- `memobus-parameter`（1,253 条）：PAIT 新编号，适用于
  `memobus-new-reg-contiguous-rw:new-register`（需安装 `memobus-new-reg-contiguous-rw`
  插件）、`memobus-new-reg-non-contiguous-rw:parameter-register`（需安装
  `memobus-new-reg-non-contiguous-rw` 插件）、`memobus-new-reg-default-r:default-register`
  （读参数初期值，只读）、`memobus-new-reg-llim-r:llim-register`（读参数下限，只读）、
  `memobus-new-reg-ulim-r:ulim-register`（读参数上限，只读）和
  `memobus-new-reg-dec-point-pos-r:decpt-register`（读参数小数位数，只读；表类型
  声明 `definitionMode: "identity"`，只套用名称/说明/别名/分类/文档，不套用参数值的
  类型/倍率/单位/枚举/Bit/范围）。各表插件按对应表类型前缀安装。新编号由参数号换算：
  `A1-01 → 1101`、`C1-01 → 3101`、`nA-04 → 44004`；
  寄存器 ID 加 `prm-` 前缀（如 `prm-a1-02`，仅内部标识），地址写作 `0x` + 4 位大写 Hex
  （如 `0x044E`），其余名称/说明/枚举/Bit/倍率/单位/范围/别名/分类/文档与 `memobus`
  空间一致。

字段覆盖（生成结果统计）：`uint16` 802、`int16` 56、其余 481 保持默认 HEX；
带倍率 378、带单位 451；有数值范围 764；有参考默认值 762；带枚举 210；
带 Bit/BitField 定义 42；关联文档的寄存器 776。

**英语本地化**：1,339 个寄存器名称、1,283 条寄存器说明、613 个枚举值、367 个 Bit
名称、85 个分类名称全部提供 `en-US`（中文为 `zh-CN`）；设备名称/说明/厂商/型号同样
双语。英文名称规则为 `<参数编号>: <英文名>`（如 `A1-02: Control Method Selection`），
通信寄存器无参数编号。`documentation` 的 781 份文档仍为中文（格式的文档字段不支持
多语言，记录在已知限制中）。

分类树：`参数`（A1、A2、b1…T4、nA，共 72 组）、`监视`（U1…U6、U8、Ud，共 8 组）、
`通信数据`（指令数据、监视数据）。寄存器 ID 为参数号小写（`a1-02`、`u1-01`、`na-04`），
`name` 以手册原始参数编号开头（中文如 `A1-02: 控制模式的选择`，英文如
`A1-02: Control Method Selection`）；通信寄存器为 `cmd-<hex>` / `mon-<hex>`，
无参数编号、名称保持原样；`aliases` 保留手册原始编号（如 `A1-02`、`nA-04`）。

## 使用

1. 在仓库根执行 `pnpm build:plugins`。
2. 打开 Mamep2026 → **Settings → Plugins → Install Plugin**，选择
   `plugins/memobus/memobus-ga700-device/release/manifest.json` 并确认安装。
3. 在寄存器表的 **Table** 菜单选择 `Select device` → `安川 GA700 变频器`（英文界面
   `Yaskawa GA700 Inverter`）→ 按预览确认关联；之后可输入地址/名称匹配、打开
   `Device Manager` 查阅完整定义与文档，或用 `Register Browser` 批量添加行。
   安装 `memobus-reg-non-contiguous-rw` 插件后，「Memobus寄存器 · 非连续读写」表
   （表类型 `memobus-reg-non-contiguous-rw:holding-register`）也会列出该设备；
   安装 `memobus-new-reg-contiguous-rw` 插件后，「MEMOBUS 新编号连续读写」表
   （表类型 `memobus-new-reg-contiguous-rw:new-register`）也会列出该设备，并按新编号匹配；
   安装 `memobus-new-reg-non-contiguous-rw` 插件后，「MEMOBUS 新编号非连续读写」表
   （表类型 `memobus-new-reg-non-contiguous-rw:parameter-register`）同样会列出该设备；
   安装 `memobus-new-reg-default-r` 插件后，「MEMOBUS 新编号参数初期值读取」表
   （表类型 `memobus-new-reg-default-r:default-register`，只读）也会列出该设备；
   安装 `memobus-new-reg-llim-r` 插件后，「MEMOBUS 新编号参数下限读取」表
   （表类型 `memobus-new-reg-llim-r:llim-register`，只读）同样会列出该设备；
   安装 `memobus-new-reg-ulim-r` 插件后，「MEMOBUS 新编号参数上限读取」表
   （表类型 `memobus-new-reg-ulim-r:ulim-register`，只读）也会列出该设备；
   安装 `memobus-new-reg-dec-point-pos-r` 插件后，「MEMOBUS 新编号参数小数位数读取」表
   （表类型 `memobus-new-reg-dec-point-pos-r:decpt-register`，只读）同样会列出该设备，
   且按身份模式绑定：只显示参数名称/说明/文档，不显示倍率、单位、枚举、范围或 Bit；
   界面切换为英文时，设备说明、分类、寄存器名称/说明、枚举与 Bit 名称显示英文；
   Documentation 页签的详细文档仍显示中文。
4. 地址按表当前进制输入：默认十进制，HEX 模式下输入 `0102` 等价于十进制 `258`。
   例如 `A1-02` 的地址为 `0x0102`（十进制 `258`），行名称在中文界面显示为
   `A1-02: 控制模式的选择`，英文界面显示为 `A1-02: Control Method Selection`。

`ga700.device.json` 同时是可单独安装的设备描述文件；但建议始终安装 `release/manifest.json`，
以保持插件身份为 `memobus-ga700-device`（单独安装会生成 `device-yaskawa--ga700` 的独立身份）。

## 从源文档重新生成

生成器只使用 Node.js 内置模块，读取 `CN_GA700` 目录中的 1 份技术手册 + 5 份补充说明：

```powershell
# 在仓库根执行；源目录也可用环境变量 GA700_SOURCE_DIR 指定
node plugins/memobus/memobus-ga700-device/scripts/generate-device.mjs --source "C:/1_Project/pait_spec_gen/CN_GA700"

# 或通过 workspace 脚本
pnpm --filter @mamep2026/memobus-ga700-device generate:device -- --source "C:/1_Project/pait_spec_gen/CN_GA700"
```

默认覆盖插件目录下的 `ga700.device.json`；可用 `--output <file>` 写到其他地方。
生成器对重复 ID/地址、补充资料地址冲突会直接报错，不会静默输出坏数据。

生成时会合并插件内置的 `scripts/i18n/en-US.json`：按寄存器 ID、分类 ID、枚举键和
Bit 位号套用英文文本。缺失任何必需英文项会直接报错，避免输出半中文半英文的数据。
该词典由英文手册 SIEP C710617 06E 的提取结果与 50 条缺失项的中译整理而成，作为
插件数据文件维护；不需要在生成时访问 PDF。

## 测试

### Vitest 集成测试

```powershell
pnpm --filter @mamep2026/memobus-ga700-device test
pnpm --filter @mamep2026/memobus-ga700-device typecheck
pnpm --filter @mamep2026/memobus-ga700-device lint
```

覆盖：清单/资源校验与包完整性、插件注册与启停贡献、`parseDevice`/`deviceIssues`
全量校验、关键寄存器（枚举/倍率/单位/bit/补充新增/去重/文档链接）、构造真实
`holding-register` 表的索引、搜索、地址提交与 `matchSheet`/`applyDefinition` 绑定、
`memobus-parameter` 空间的新编号换算与表类型校验（含 `decpt-register` 的
`definitionMode: "identity"` 投影与绑定）；
以及 `zh-CN` 与 `en-US` 两种语言下的名称、说明、枚举、Bit 与分类完整性/索引/匹配；
全程不建立通信会话。

### Playwright E2E（Web）

用例位于 `tests/e2e/web/ga700-device.spec.ts`，由 `tests/e2e-web` 的
`discoverPluginProjects` 自动发现（project 名 `memobus-ga700-device`），使用生产构建 +
系统 Edge + mock 传输：

```powershell
# 先构建插件；测试内部会自动 build:e2e 并启动 vite preview
pnpm --filter @mamep2026/memobus-ga700-device test:e2e:web

# 等价命令（需已执行 pnpm build:plugins）
pnpm --filter @mamep2026/e2e-web exec playwright test --project=memobus-ga700-device
```

验证（英文界面）：安装 `release/manifest.json` → Device Manager 概览/英文分类检索/
英文寄存器详情/内嵌中文文档；绑定保持寄存器表 → 输入地址命中英文名称、英文枚举、
倍率、单位、补充新增参数 → 展开二进制指令位（英文 Bit 名称）→ Register Browser
按别名搜索并添加行 → mock 传输请求数保持 0。

集成与 E2E 均为模拟传输，不能替代真实 GA700 设备联调；本轮未做真机验证。

## 边界与注意

- 数据来自安川技术手册的中文翻译/转换版 Markdown，自动提取难免受 OCR、排版和
  Markdown 转换瑕疵影响；英文名称/说明来自英文手册 SIEP C710617 06E，手册之间个别
  标注可能不同。关键校正和限制记录在
  [docs/数据来源与映射规则.md](docs/数据来源与映射规则.md)。
- 英文覆盖设备名称/说明、分类、寄存器 `name`/`description`、枚举值和 Bit 名称；
  内嵌文档 `documentation`（781 份）仍为中文，因为设备描述格式的文档字段是单语言
  字符串，不随界面语言切换。`vendor`/`model` 为非本地化字符串，采用英文中性写法。
- 缺少英文手册条目的 49 个补充新增寄存器及 `o2-09` 由中文翻译补全；其中 8 个枚举
  与 8 个含冒号选项的英文枚举使用显式词典，其余从英文手册说明提取。
- 补充说明只追加形式化登记的新寄存器，并把既有参数的变更写入该寄存器文档的
  “补充说明”小节；不静默改写主手册的数值范围/默认值。
- 手册资料版权归安川电机所有，本插件仅作为开发调试参考；设备行为以实际产品和
  最新官方手册为准。
