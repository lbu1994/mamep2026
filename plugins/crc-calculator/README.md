# CRC Calculator

在 Mamep2026 中离线计算文本、HEX、Base64 和文件的 CRC 校验值。

## 功能

- 22 组 CRC-8、CRC-16、CRC-24、CRC-32、CRC-64 预设及自定义参数。
- Text、HEX、Base64 和二进制文件输入；文件最大 50 MiB，文本最大 1 MiB UTF-8 字节。
- HEX、BIN、Base64 结果及复制，文件计算支持进度和取消。
- 侧边栏打开单实例工具标签页，跟随主程序主题和语言。
- 文本与参数随工作区保存，重启后再次打开恢复；文件和结果不保存。

## 安装

需要支持插件 API `2.1` 的 Mamep2026。从仓库根执行：

```powershell
pnpm build:plugins
```

在 Settings → Plugins 中手动安装
`plugins/crc-calculator/release/crc-calculator.json`。确认 UI 贡献和文件读取权限。
插件使用隔离 Worker，不连接设备、不访问网络。

## 快速开始

1. 点击侧边栏的 CRC Calculator。
2. 保留 HEX 和 CRC-16/MODBUS，输入 `31 32 33 34 35 36 37 38 39`。
3. 点击 Calculate，HEX 结果为 `4B37`。
4. 再次点击侧边栏按钮会激活已有标签页，不会创建第二个实例。

## 常用示例

| 输入方式     | 输入                         | 算法            | HEX 结果           |
| ------------ | ---------------------------- | --------------- | ------------------ |
| Text / UTF-8 | `123456789`                  | CRC-16/MODBUS   | `4B37`             |
| HEX          | `31 32 33 34 35 36 37 38 39` | CRC-32/ISO-HDLC | `CBF43926`         |
| Base64       | `MTIzNDU2Nzg5`               | CRC-64/ECMA-182 | `6C40DF5F0B497347` |

选择 File 后点击 Choose file，或拖入文件，再点击 Calculate。计算使用原始文件字节，
不按文本解码；Cancel 停止当前计算。空文件和空文本均可计算。

## 参数

| 参数               | 说明                                                          |
| ------------------ | ------------------------------------------------------------- |
| Input format       | HEX、Text、Base64 或 File                                     |
| Character encoding | UTF-8、ASCII、UTF-16LE/BE、UTF-32LE/BE、Latin-1；仅 Text 有效 |
| Algorithm          | 预设或 Custom；切换到 Custom 保留当前参数                     |
| Width              | 8、16、24、32 或 64 位                                        |
| POLY               | 正常形式的多项式 HEX，省略最高位，不得为零                    |
| INIT / XOROUT      | 初始值及最终异或值，HEX，数值不得超过位宽                     |
| REFIN / REFOUT     | 输入字节位反转及最终寄存器位反转                              |

HEX 输入允许空白，不使用 `0x` 前缀，必须包含完整字节。文本中的空白保留，不自动添加 BOM。
Base64 使用标准字母表和完整填充。输出 HEX/BIN 按位宽补零；输出 Base64 编码大端 CRC
字节。例如 `4B37` 的 Base64 为 `Szc=`，它不是 Modbus RTU 帧尾的低字节优先排列。

## 常见问题

- **为什么结果与另一个工具不同？** 核对位宽、POLY、INIT、XOROUT、REFIN、REFOUT、输入格式及编码。
- **参考页面的 CRC-64-ECMA 对应哪个预设？** 选择 `CRC-64/XZ (reference ECMA)`。
  标准 `CRC-64/ECMA-182` 是另一组参数。
- **重启后为什么没有结果或文件？** 只恢复文本和算法参数，需要重新选择文件并点击 Calculate。
- **复制失败怎么办？** 选中结果手动复制；不会把复制失败显示为成功。
- **在哪里运行测试？** 参阅开发指南，插件所有单元、集成及 E2E 用例均在本目录的 `tests/` 中。

## 开发与实现

功能参考 [CRC 在线计算](https://www.lddgo.net/encrypt/crc)，算法命名参考
[CRC RevEng 参数目录](https://reveng.sourceforge.io/crc-catalogue/all.htm)。插件计算不调用这些网站。

- [开发指南](docs/DEVELOPMENT.md)
- [架构](docs/ARCHITECTURE.md)
