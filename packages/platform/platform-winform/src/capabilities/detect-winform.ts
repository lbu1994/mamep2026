/**
 * WinForm 平台探测（纯读全局对象，不调用任何宿主 API）。
 *
 * 宿主在文档创建时注入版本化标记 `window.mamepWinForm`（见 `apps/winform/MainForm.cs`）：
 * `{ platform: "winform", bridgeVersion: 0 }`。WebView2 通用的 `chrome.webview` 不作为判定依据，
 * 避免其他 WebView2 宿主被误判为 WinForm。
 */
import type { WebView2Messaging } from "../bridge/webview2-bridge";

/** 读对象属性（非对象或缺失返回 undefined；不抛出）。 */
function readProperty(target: unknown, name: string): unknown {
  if (typeof target !== "object" || target === null || !(name in target)) {
    return undefined;
  }
  return Reflect.get(target, name);
}

function isWebView2Messaging(value: unknown): value is WebView2Messaging {
  return (
    typeof readProperty(value, "postMessage") === "function" &&
    typeof readProperty(value, "addEventListener") === "function"
  );
}

/** 是否运行在 WinForm 宿主（WebView2）中：读取宿主注入的版本化平台标记。 */
export function isWinFormPlatform(globalObject: unknown = globalThis): boolean {
  const marker = readProperty(globalObject, "mamepWinForm");
  return (
    readProperty(marker, "platform") === "winform" &&
    readProperty(marker, "bridgeVersion") === 0
  );
}

/** 取得 WebView2 消息面（`window.chrome.webview`）；不可用返回 undefined。 */
export function resolveWebView2Messaging(
  globalObject: unknown = globalThis,
): WebView2Messaging | undefined {
  const webview = readProperty(readProperty(globalObject, "chrome"), "webview");
  return isWebView2Messaging(webview) ? webview : undefined;
}
