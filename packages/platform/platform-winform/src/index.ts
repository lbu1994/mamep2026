/**
 * WinForm（WebView2）平台包：字节传输桥 + 能力矩阵 + 平台探测。
 *
 * 宿主（`apps/winform`）只提供 TCP 字节管道与保持唤醒；Modbus 语义、会话与调度均在页面 JS 内。
 * 探测函数从 `@mamep2026/platform-winform/detect-winform` 子路径导入（composition root 同步判定，不加载桥实现）。
 */
export * from "./bridge/webview2-protocol";
export * from "./bridge/webview2-bridge";
export * from "./capabilities/winform-capabilities";
export * from "./transport/winform-tcp-platform";
export * from "./capabilities/detect-winform";
