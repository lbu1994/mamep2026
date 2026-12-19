/**
 * 把 VSCode 当前颜色主题写入生产 Webview 的 `<html>`（纯函数，可单测）。
 *
 * 首屏前置脚本（`apps/web/src/bootstrap/boot-theme-script.ts`）在模块加载前读取该属性，使 VSCode
 * 首帧与编辑器主题一致；属性存在时优先于 Webview 启动缓存（缓存只是上次的快照）。
 * 值只能是 `light` / `dark`（由扩展侧 `toColorThemeKind` 映射，高对比度归入 dark），不接受外部输入。
 *
 * 与 `apps/web/src/bootstrap/boot-preferences.ts` 的 `HOST_THEME_ATTRIBUTE` 同名，修改时需同步。
 */
export const HOST_THEME_ATTRIBUTE = "data-mamep-host-theme";

export type HostThemeKind = "light" | "dark";

/**
 * 在根 `<html ...>` 标签上追加宿主主题属性。
 * 构建产物的根标签固定为 `<html lang="en">`；若未匹配则原样返回（首屏回退到启动缓存）。
 */
export function withHostThemeAttribute(
  html: string,
  theme: HostThemeKind,
): string {
  return html.replace(
    /<html(\s[^>]*)?>/,
    (_tag, attributes: string | undefined) =>
      `<html${attributes ?? ""} ${HOST_THEME_ATTRIBUTE}="${theme}">`,
  );
}
