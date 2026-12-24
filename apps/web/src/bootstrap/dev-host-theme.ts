/**
 * 开发模式（Vite dev server）下的宿主主题标记注入。
 *
 * 生产 VSCode Webview 由扩展把主题写进根 `<html>`；开发模式下 Webview 主 frame 以 iframe 加载
 * dev server，扩展无法改写 dev 服务器返回的 HTML。因此 iframe 地址携带查询参数
 * `mamepHostTheme=light|dark`（见 `apps/vscode-extension/src/webview/html.ts`），由本函数在 dev
 * 变换阶段写入根标签，使前置脚本在开发与生产中读取同一标记。
 *
 * 仅在 dev 服务（`apply: "serve"`）中使用，生产构建不包含此路径。
 */
import { HOST_THEME_ATTRIBUTE } from "./boot-preferences-contract.ts";

/** iframe 查询参数名（与 VSCode 扩展 `html.ts` 的 dev iframe 地址保持一致）。 */
export const DEV_HOST_THEME_QUERY = "mamepHostTheme";

/**
 * 若请求地址带有合法的宿主主题查询参数，则在根 `<html` 标签上写入对应属性；否则原样返回。
 * @param originalUrl dev 服务器收到的请求地址（相对或绝对均可）。
 */
export function applyDevHostThemeQuery(
  html: string,
  originalUrl: string | undefined,
): string {
  const params = new URL(originalUrl ?? "/", "http://localhost").searchParams;
  const theme = params.get(DEV_HOST_THEME_QUERY);
  const language = params.get("mamepLanguage");
  if (language === "en-US" || language === "zh-CN") {
    html = html.replace(/<html(?=[\s>])/, `<html data-mamep-language="${language}"`);
  }
  if (theme !== "light" && theme !== "dark") return html;
  return html.replace(/<html(?=[\s>])/, `<html ${HOST_THEME_ATTRIBUTE}="${theme}"`);
}
