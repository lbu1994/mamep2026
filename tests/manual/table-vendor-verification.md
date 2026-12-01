# 表格与 Android 厂商插件验收用例

本用例集记录表格组件自动化验收结果，并对应厂商协议插件 Android 自动化验收。未执行项保留为 `NOT RUN`，缺设备或环境记为 `BLOCKED`，不能因脚本存在而判定通过。

## 执行准备与证据

- 记录提交号、产物版本/哈希、OS、宿主版本、显示缩放、语言、设备/驱动。测试使用专用工作区和测试数据。
- 每例保存操作步骤、输入、独立期望值、实际结果、截图/录屏、错误、清理结果及证据路径。通信场景另外记录 request ID、原始收发帧和时间；模拟对端与实际厂商设备分开登记。
- Android 用例沿用 `openAppSession()`，会清除测试应用数据。执行前备份需保留的工作区和插件；不把应用数据清空描述成恢复了原数据。
- 普通行结果不能代替范围行、位明细。
- 本文的“固定列”指 [RegisterTable](../../packages/ui/src/components/RegisterTable.tsx) 中的固定宽度列；当前桌面与移动端均不冻结列，不新增左右冻结能力。
- 粘贴按现有行 CSV 契约验证 `Name,Address,Data,Type,Comment` 的多行多字段输入。任意矩形区域覆盖、Excel 任意格式粘贴不属于已确认能力。
- 2026-11-30 执行基线：提交 `5ca05cf88a6a6ff9bae14354c328f5a29e2bdff8`；Windows 11 `10.0.26300` x64，系统语言 `zh-CN`，显示缩放 200%；Edge `158.0.4370.45`，VSCode `1.148.0`；桌面分辨率为 1440×900，自动化视口按测试配置为 1600×900 或 1600×1000。当前未发现 `adb`/Android 真机。

| 用例            | 平台/环境                               | 实际结果                                             | 证据路径                                                                                        | 清理结果                                                 | 状态及原因                                                            |
| --------------- | --------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------- |
| TB-01（三种行） | Windows Edge，开发服务器与模拟传输      | 3/3 通过，0 失败、0 跳过、0 偶发，用时 30.1 秒       | `tests/e2e-web/test-results/table-combinations.json`（SHA-256 `9AD7106FA6B7B2D767EC68D38D9D6DE2233783EF1EBCBA2977537730C5ED4768`） | Playwright 关闭测试上下文                                | PASS（2026-11-30）；不代表生产宿主通过                    |
| TB-02           | Windows VSCode，生产 Webview 与回环 TCP | 1/1 通过，0 失败、0 跳过、0 偶发，用时 17.8 秒；118 次不同 UI Data 更新、124 次响应、2 行×5 列粘贴；最大在途请求 1、错误 0 | `tests/e2e-vscode/test-results/lifecycle.json`（SHA-256 `7B82819774895E37FB7B387ADC39C122A3FD69E0C492DB7D5511D8A5B9A1F9A3`）；trace 与截图位于 `tests/e2e-vscode/test-results/lifecycle/`，截图为 `table-after-paste.png` | 剪贴板恢复为空文本；对端连接数 0；临时用户目录已删除 | PASS（2026-11-30）；只证明纯文本系统剪贴板、生产 Webview 与回环 TCP，不证明物理设备 |
| TB-03（Web 自动化） | Windows Edge，开发服务器与模拟剪贴板 | 8/8 通过，0 失败、0 跳过、0 偶发，用时 99.5 秒      | `tests/e2e-web/test-results/row-clipboard.json`（SHA-256 `F5D85039ED31709EC749F734D32E85D3E8AABFEBF4A9A5112E711FA36BC414D2`） | Playwright 关闭测试上下文                                | PASS（2026-11-30）；模拟剪贴板不代表 TB-02 真实系统剪贴板通过 |

## 表格自动化

```powershell
$env:NO_PROXY = "localhost,127.0.0.1,::1"
$env:PLAYWRIGHT_JSON_OUTPUT_NAME = "test-results/table-combinations.json"
pnpm --filter @mamep2026/e2e-web exec playwright test tests/register-table-1000-perf.spec.ts -g 'fixed-width columns' '--reporter=list,json' --output=test-results/table-combinations

$env:PLAYWRIGHT_JSON_OUTPUT_NAME = "test-results/row-clipboard.json"
pnpm --filter @mamep2026/e2e-web exec playwright test tests/row-clipboard.spec.ts '--reporter=list,json' --output=test-results/row-clipboard

pnpm build:vscode
$env:MAMEP_VSCODE_EXECUTABLE = Join-Path $env:LOCALAPPDATA "Programs\Microsoft VS Code\Code.exe"
pnpm --filter @mamep2026/e2e-vscode exec playwright test -c playwright.lifecycle.config.ts -g 'real Webview renders'
```

VSCode 用例使用实际 Workbench、生产 Webview 产物、Extension Host 与 TCP 回环对端；不启用假串口，不证明物理设备性能或已安装 VSIX 的 ABI。它会保存并恢复纯文本剪贴板；剪贴板含图像/HTML 等其他格式时直接报准备失败，不覆盖内容。测试期间不要另行复制内容。报告与 trace 位于 `tests/e2e-vscode/test-results/lifecycle*`，运行前归档旧报告。

| ID    | 入口与步骤                                                                                                                                                                        | 期望与证据                                                                                                                                                                                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TB-01 | [组合测试](../e2e-web/tests/register-table-1000-perf.spec.ts)：各用 1000 个父行，首行分别为普通/范围/位明细行，范围展开 2 子行，位明细展开 16 位；拖宽 Name，滚至末行再返回并编辑 | 固定宽度 No 列无拖拽手柄且宽度变化不超过 1px；Name 实际增宽；DOM 行数小于 100；首尾行身份、地址、Data 正确；返回后派生行仍展开，编辑提交正常，列宽保持。三类独立报告，不互相替代。                                      |
| TB-02 | [VSCode 测试](../e2e-vscode/real/lifecycle.spec.ts)：单行真实 TCP 轮询，先返回 0x1234，再从 0x2000 逐次递增；对端延迟设 5ms；观察至少 10 次不同 Data 更新时粘贴两行五列 CSV       | 保留实际 DOM 更新时间与对端收发时间，配置的 5ms 不代表实测 UI 周期；播报用语不在自动化范围。粘贴两行全部字段正确，包括逗号转义与范围值；新行不自动轮询/写入；原行继续更新；所有观察值均来自对端响应；关闭连接后无请求。 |
| TB-03 | [现有跨表粘贴测试](../e2e-web/tests/row-clipboard.spec.ts)：键盘/菜单、连续/离散选择、剪贴板写成功/失败                                                                           | 整批粘贴不丢行、不重复旧剪贴板，撤销/重做保留行身份；此项复用已有用例，不另写等价脚本。真实系统剪贴板路径由 TB-02 补充。                                                                                       |

## Android MEMOBUS 自动化

```powershell
pnpm build:plugins
pnpm build:android
$env:PLAYWRIGHT_JSON_OUTPUT_NAME = "test-results/vendor-report.json"
pnpm --filter @mamep2026/e2e-android exec playwright test tests/plugin-runtime.spec.ts -g 'vendor MEMOBUS' '--reporter=list,json' --output=test-results/vendor
```

需要已授权真机、JDK/SDK 和解锁屏幕。缺少 adb/真机不能记为通过；`--list` 仅发现测试。用例通过文件 input 提交真实源码，绕过 Android 系统文件选择器 UI。源码变体包装实际 MEMOBUS 构建产物，不修改 codec 或协议，继续要求 `same-process` 明确授权；它验证插件生命周期失败的影响范围，不证明同进程插件具备安全沙箱。

| ID    | 入口与步骤                                                                                                              | 期望与证据                                                                                                                                                                                         |
| ----- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AV-01 | [现有生命周期用例](../e2e-android/tests/plugin-runtime.spec.ts)：授权安装、禁用、reload、重新启用、卸载                 | 启用贡献存在；禁用/reload/卸载无残留；批准与启用状态落盘；卸载清理完成。                                                                                                                           |
| AV-02 | 同文件新增 `source replacement and activation failure`：安装源码版本 1，禁用后取消版本 2 安装，再明确批准版本 2；reload | 取消保留旧源码和禁用状态；确认后版本 2 激活标记生效且贡献只有一份；reload 仍执行版本 2；独立 Custom Function Code 插件贡献保持。此流程使用已有“禁用后重新安装”接口，不假定支持热替换启用中的插件。 |
| AV-03 | AV-02 中批准版本 3，让实际 codec 注册后在 activate 抛出指定错误；随后安装健康版本 4；最后提交顶层 import 抛错的版本 5   | 版本 3 显示错误、被禁用并撤销贡献，其他插件仍可用；版本 4 重新批准后恢复；版本 5 预览失败，不显示安装批准框、不替换版本 4。保留失败/恢复存储附件，结束卸载两个测试插件。                           |

[MEMOBUS 向量测试](../../plugins/yaskawa-memobus-67h-010dh-010eh/src/memobus-codec.test.ts)可用于核对协议参考。MEMOBUS 仅支持 RTU，不增加 TCP 验收。
