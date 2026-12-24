import { initialLanguage } from "@mamep2026/domain";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { type ColorThemeKind } from "@mamep2026/platform-api";
import { getDevHtml } from "./webview/html";
import { buildWebviewCsp } from "./webview/prod-csp";
import { withHostThemeAttribute } from "./webview/host-theme";

export function getWebviewHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  devUrl: string | undefined,
  theme: ColorThemeKind,
): string {
  if (devUrl === undefined) return getProdHtml(webview, extensionUri, theme);
  // dev 模式：主 frame 以 iframe 加载 dev server + 中继脚本桥接 window.mamepHost
  // （详见 webview/html.ts；iframe 内应用用 postMessage 桥，主 frame 中继到扩展宿主）。
  return getDevHtml({ devUrl, theme, language: initialLanguage(vscode.env.language) });
}

/**
 * 生产模式：读取打包进扩展的共享 UI 构建产物（dist/media/index.html），把相对资源路径
 * 重写为 webview.asWebviewUri()（仅允许 localResourceRoots 内资源），并在 module script
 * 之前注入 webview bridge 经典脚本（同步执行、先于 deferred module script，保证
 * window.mamepHost 先于共享 UI 就绪）。
 * CSP：VSCode 1.134+ 的 webview 资源经 file+.vscode-resource.vscode-cdn.net 虚拟源加载
 * （非文档同源），构建期静态 CSP 的 'self' 会拦截脚本；因此用 webview.cspSource（资源源）
 * 重写 CSP meta，并保留 style-src 'unsafe-inline'（antd CSS-in-JS）。构建期的首屏主题脚本
 * hash 从 bundled CSP 原样保留（见 ./webview/prod-csp.ts）。
 * 首屏主题：把当前编辑器主题写入 <html data-mamep-host-theme>（见 ./webview/host-theme.ts），
 * 前置脚本据此在模块加载前着色。
 */
function getProdHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  theme: ColorThemeKind,
): string {
  const mediaUri = vscode.Uri.joinPath(extensionUri, "dist", "media");
  const indexHtml = withHostThemeAttribute(
    fs.readFileSync(vscode.Uri.joinPath(mediaUri, "index.html").fsPath, "utf8"),
    theme,
    initialLanguage(vscode.env.language),
  );
  const bridgeUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, "vscode-bridge.js"));
  const toWebviewUri = (mediaPath: string): string =>
    webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, mediaPath)).toString();

  // Webview 专用 CSP：资源源用 webview.cspSource（VSCode 版本无关），'self' 保留兜底。
  // 策略内容见 ./webview/prod-csp.ts（含插件 Blob Worker 所需 worker-src）。
  const bundledCsp =
    /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/.exec(indexHtml)?.[1] ?? "";
  const csp = buildWebviewCsp(webview.cspSource, bundledCsp);

  return (
    indexHtml
      // <base> 指向 media 的 asWebviewUri 根：兜底运行时构造的相对 URL（标准 Webview 模式）。
      .replace("<head>", `<head>\n    <base href="${webview.asWebviewUri(mediaUri).toString()}" />`)
      // 用 Webview 专用 CSP 替换构建期静态 CSP meta（'self' 在 1.134+ 会拦截脚本）。
      .replace(
        /<meta http-equiv="Content-Security-Policy" content="[^"]*" \/>/,
        `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      )
      .replace(/\.\/assets\/([^"']+\.js)/g, (_match, file: string) =>
        toWebviewUri(`assets/${file}`),
      )
      .replace(/\.\/assets\/([^"']+\.css)/g, (_match, file: string) =>
        toWebviewUri(`assets/${file}`),
      )
      .replace(/href="\.\/favicon\.svg"/, () => `href="${toWebviewUri("favicon.svg")}"`)
      .replace(
        '<script type="module"',
        `<script src="${bridgeUri}"></script>\n    <script type="module"`,
      )
  );
}
