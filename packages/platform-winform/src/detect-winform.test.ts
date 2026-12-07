import { describe, expect, it } from "vitest";
import { isWinFormPlatform, resolveWebView2Messaging } from "./detect-winform";

const winformMarker = { platform: "winform", bridgeVersion: 1 };
const messaging = {
  postMessage: () => undefined,
  addEventListener: () => undefined,
};

describe("isWinFormPlatform", () => {
  it("宿主注入版本化标记 → true", () => {
    expect(isWinFormPlatform({ mamepWinForm: winformMarker })).toBe(true);
  });

  it.each([
    ["没有标记", {}],
    ["其他平台标记", { mamepWinForm: { platform: "electron", bridgeVersion: 1 } }],
    ["不支持的桥版本", { mamepWinForm: { platform: "winform", bridgeVersion: 2 } }],
    ["只有 WebView2 通用对象（无 WinForm 标记）", { chrome: { webview: messaging } }],
    ["标记是字符串", { mamepWinForm: "winform" }],
    ["全局对象为 null", null],
    ["全局对象为原始值", "winform"],
  ])("%s → false", (_name, globalObject) => {
    expect(isWinFormPlatform(globalObject)).toBe(false);
  });
});

describe("resolveWebView2Messaging", () => {
  it("chrome.webview 具备 postMessage 与 addEventListener → 返回同一对象", () => {
    const webview = { postMessage: () => undefined, addEventListener: () => undefined };
    expect(resolveWebView2Messaging({ chrome: { webview } })).toBe(webview);
  });

  it.each([
    ["没有 chrome", {}],
    ["没有 webview", { chrome: {} }],
    ["缺少 postMessage", { chrome: { webview: { addEventListener: () => undefined } } }],
    ["缺少 addEventListener", { chrome: { webview: { postMessage: () => undefined } } }],
    ["全局对象为 null", null],
  ])("%s → undefined", (_name, globalObject) => {
    expect(resolveWebView2Messaging(globalObject)).toBeUndefined();
  });
});
