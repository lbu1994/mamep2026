import type { Page } from "@playwright/test";

/**
 * 隐藏 VS Code 宿主的通知浮层。
 *
 * 扩展市场/网络类错误会在窗口右下角弹出 toast，并拦截其下方 webview 的指针事件；
 * Playwright 的命中检测覆盖整页（含 webview 外层），鼠标点击会持续等待直到超时。
 * 这些提示与 Mamep 应用无关，注入样式隐藏即可（不关闭扩展、不修改工作台逻辑）。
 */
export async function hideHostNotificationToasts(
  workbox: Page,
): Promise<void> {
  await workbox.addStyleTag({
    content: ".notifications-toasts { display: none !important; }",
  });
}
