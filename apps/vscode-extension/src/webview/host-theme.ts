/** Pass the editor theme and initial language to the page before its first render. */
export const HOST_THEME_ATTRIBUTE = "data-mamep-host-theme";

export type HostThemeKind = "light" | "dark";

/**
 * 在根 `<html ...>` 标签上追加宿主主题属性。
 * 构建产物的根标签固定为 `<html lang="en">`；若未匹配则原样返回（首屏回退到启动缓存）。
 */
export function withHostThemeAttribute(
  html: string,
  theme: HostThemeKind,
  language?: "en-US" | "zh-CN",
): string {
  const locale = language ? ` data-mamep-language="${language}"` : "";
  return html.replace(
    /<html(\s[^>]*)?>/,
    (_tag, attributes: string | undefined) =>
      `<html${attributes ?? ""} ${HOST_THEME_ATTRIBUTE}="${theme}"${locale}>`,
  );
}
