/**
 * Android（Capacitor）Host 工厂（本模块只在 Android 平台被动态 `import()`）。
 *
 * Load Capacitor runtime modules only for Android through the platform package's
 * `/capacitor`, `/capacitor-files`, and `/capacitor-app` subpaths.
 * Browser, Electron and VSCode builds do not load these runtime modules.
 *
 * 会话仍在 JS 内（`AndroidAppHost` 委托 `BrowserAppHost` + 本地 `TcpSessionHost`），传输桥由本
 * 工厂注入 —— 红线：Capacitor 插件调用只允许出现在 `packages/platform/platform-android` 与 `apps/android`
 * （docs/AGENTS.md §32），故本文件只**调用** `platform-android` 的桥工厂。
 *
 * **异步装配**：Android 的 `executablePlugins` 由**运行时探测**（Blob Worker +
 * Worker 内 blob entry 动态 import）决定，故本工厂先 await `resolveAndroidHostCapabilities()`
 * 再构造宿主——能力在 UI 首次读取前即定型，无需额外响应式信号。
 */
import type { AndroidAppLifecycleBridge } from "@mamep2026/platform-android";
import { createCapacitorTransportBridge } from "@mamep2026/platform-android/capacitor";
import { createCapacitorFileBridge } from "@mamep2026/platform-android/capacitor-files";
import { createCapacitorAppLifecycleBridge } from "@mamep2026/platform-android/capacitor-app";
import { IndexedDBWorkspaceRepository } from "@mamep2026/platform-web";
import { AndroidAppHost } from "../android/android-app-host";
import { resolveAndroidHostCapabilities } from "../android/android-capabilities-probe";
import type { AppHost } from "@mamep2026/ui";
import type { PlatformHostFactory } from "../../platform/host-assembly";
import { useAppStore } from "@mamep2026/ui/runtime";
import { environmentLanguage, systemTheme } from "../../bootstrap/environment";
import { IndexedDBPluginStore } from "../../plugins/indexeddb-plugin-store";

export const createAndroidHost: PlatformHostFactory = async ({
  context,
  signal,
}) => {
  // 应用生命周期桥：返回键（宿主）与前后台（下方订阅）共用同一实例。
  const appLifecycle = createCapacitorAppLifecycleBridge();
  // 插件执行能力探测：Blob Worker 可用性随系统 WebView 版本变化，必须实测。
  const capabilities = await resolveAndroidHostCapabilities();
  // 工作区与插件存储复用浏览器 IndexedDB 路径（WebView 原生支持）。
  const kv = context.createIdbKeyValueStore();
  const host = new AndroidAppHost({
    bridge: createCapacitorTransportBridge(),
    fileBridge: createCapacitorFileBridge(),
    appLifecycle,
    capabilities,
    repository: new IndexedDBWorkspaceRepository(kv, __APP_VERSION__, environmentLanguage()),
    pluginStore: new IndexedDBPluginStore(kv, __APP_VERSION__),
    codecRegistry: context.codecRegistry,
    syncRegistries: context.syncRegistries,
    resolveAddressTransform: context.resolveAddressTransform,
    getDataTypeResolver: () => context.dataTypeResolver,
    mockTransport: context.mockTransport,
  });
  subscribeAppStateChange(host, appLifecycle, signal);
  return host;
};

/**
 * Android 前后台状态（`@capacitor/app`）：部分 OEM 上 WebView 的
 * visibilitychange 在进程被冻结时不可靠，故用原生 appStateChange 兜底。与 visibilitychange
 * 路径都调用幂等的 `setBackgroundSuspended`（重复调用为空操作），可安全并存。
 *
 * 退订挂在本平台装配的取消信号上：装配被取消（StrictMode 双挂载 / 卸载）时释放监听。
 */
function subscribeAppStateChange(
  host: AppHost,
  appLifecycle: AndroidAppLifecycleBridge,
  signal: AbortSignal,
): void {
  let unsubscribe: (() => void) | null = null;
  let disposed = false;
  signal.addEventListener(
    "abort",
    () => {
      disposed = true;
      unsubscribe?.();
      unsubscribe = null;
    },
    { once: true },
  );
  void appLifecycle
    .onAppStateChange((isActive) => {
      if (disposed) return;
      if (isActive) useAppStore.getState().setSystemTheme(systemTheme());
      host.setBackgroundSuspended?.(!isActive);
    })
    .then((off) => {
      if (disposed) {
        off();
        return;
      }
      unsubscribe = off;
    })
    .catch(() => {
      // 桥不可用（插件未注册）：保持 visibilitychange 单路径，不阻断启动。
    });
}
