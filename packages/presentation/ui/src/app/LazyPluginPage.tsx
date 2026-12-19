import { lazy } from "react";

/**
 * 代码分割：仅按需打开的弹窗/抽屉使用
 * `React.lazy` 动态 import——antd 重组件与帮助正文等只在首次使用时下载，首个 chunk
 * 显著减小（与 vite.config.ts 的 vendor 分包配合）。
 *
 * 注意：**每个懒组件必须各自包一层 `<Suspense>`**——若共用同一 boundary，任一组件
 * 挂起时会把该 boundary 下的其余兄弟节点一并卸载（弹窗互相消失）。挂载门控见
 * `useOpenedOnce`（首次打开才挂载，此后常驻以保留 antd 关闭动画）。
 *
 * Settings 使用响应式 Modal（`SettingsDrawer`），仍为懒加载 + `useOpenedOnce` 门控，
 * store 字段名（`settingsModalOpen`）保持不变。插件管理位于 Settings 的「Plugins」页签。
 *
 * `ConnectionSettingsModal` 在宿主与工作区就绪后自动打开；插件恢复尚未完成时，
 * 连接动作会被门控。它为首次打开单独懒加载，且不能与其它懒组件共用 Suspense。
 */
export const PluginPageHost = lazy(() =>
  import("../features/plugin/PluginPageHost").then((module) => ({
    default: module.PluginPageHost,
  })),
);
