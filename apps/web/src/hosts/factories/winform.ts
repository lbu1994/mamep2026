/**
 * WinForm（WebView2）Host 工厂（本模块只在 WinForm 平台被动态 `import()`）。
 *
 * 边界：只做装配（WebView2 消息桥 + 浏览器 Web Serial 平台宿主 + IndexedDB 存储）。
 * TCP 字节传输与 RTU 路由等实现细节在 `WinFormAppHost` 与 `@mamep2026/platform-winform` 内。
 */
import { createWebView2TransportBridge, resolveWebView2Messaging } from "@mamep2026/platform-winform";
import { BrowserPlatformHost, IndexedDBWorkspaceRepository } from "@mamep2026/platform-web";
import type { PlatformHostFactory } from "../../platform/host-assembly";
import { environmentLanguage } from "../../bootstrap/environment";
import { IndexedDBPluginStore } from "../../plugins/indexeddb-plugin-store";
import { WinFormAppHost } from "../winform/winform-app-host";

export const createWinFormHost: PlatformHostFactory = ({ context }) => {
  // WebView2 消息面缺失 = 宿主契约未满足：明确失败，不静默回退浏览器路径（与 Electron 工厂同口径）。
  const messaging = resolveWebView2Messaging();
  if (messaging === undefined) {
    throw new Error("WinFormAppHost requires the WebView2 bridge (window.chrome.webview).");
  }
  const serial = navigator.serial;
  const platformHost =
    serial !== undefined
      ? new BrowserPlatformHost({ serial })
      : new BrowserPlatformHost({});
  // 工作区与插件存储共享同一 IndexedDB KV（不同 key：workspace / plugins），与浏览器路径一致。
  const kv = context.createIdbKeyValueStore();
  return new WinFormAppHost({
    bridge: createWebView2TransportBridge({ messaging }),
    platform: platformHost,
    compatibilityEnv: context.compatibilityEnv,
    repository: new IndexedDBWorkspaceRepository(kv, __APP_VERSION__, environmentLanguage()),
    mockTransport: context.mockTransport,
    pluginStore: new IndexedDBPluginStore(kv, __APP_VERSION__),
    codecRegistry: context.codecRegistry,
    syncRegistries: context.syncRegistries,
    resolveAddressTransform: context.resolveAddressTransform,
    getDataTypeResolver: () => context.dataTypeResolver,
  });
};
