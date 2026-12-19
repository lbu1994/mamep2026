/**
 * WinForm（WebView2）平台能力矩阵。
 *
 * 以浏览器能力为底（页面运行的是同一套共享 UI，RTU 走 Web Serial 与浏览器一致），仅覆盖有差异的项，
 * 并**如实声明**（AGENTS.md §5：平台能力必须真实声明，不得靠捕获异常探测）：
 * - `modbusTcp: true`：TCP 经宿主 TcpClient 字节管道（WebView2 页面本身无法直连 TCP）；
 * - `keepAwake: true`：`setKeepScreenOn` 由宿主 `SetThreadExecutionState` 实现。
 * `browserCapabilities.modbusTcp` 保持 false，不受影响。
 */
import { browserCapabilities, type PlatformCapabilities } from "@mamep2026/domain";

export const winformCapabilities: PlatformCapabilities = Object.freeze({
  ...browserCapabilities,
  modbusTcp: true,
  keepAwake: true,
});
