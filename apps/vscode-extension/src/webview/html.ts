/**
 * Webview HTML 生成（纯函数，不依赖 vscode 模块，可单测；docs/TECH_DESIGN.md §22.2）。
 *
 * dev 模式（MAMEP_DEV_URL）：Webview 主 frame 以 <iframe src="${devUrl}/?mamepVscode=1">
 * 加载 Vite dev server 的 index.html（渲染/HMR 由 Vite 处理，与浏览器/Electron 同页面）。
 * window.mamepHost 的建立方式（VSCode Webview 官方消息机制，见
 * code.visualstudio.com/api/extension-guides/webview）：
 *   - iframe 内应用（apps/web/src/hosts/vscode/vscode-dev-bridge.ts）把 window.parent.postMessage 封装
 *     成 VsCodeApi，复用 platform-api 的 createVscodeBridge 设置 window.mamepHost
 *     （HostMessage v0 类型化 RPC）→ App.tsx 装配 VscodeAppHost，串口枚举走
 *     serial-enumerate RPC（Extension Host 真实串口列表，antd Select 下拉）；
 *   - 本主 frame 中继脚本转发：iframe → acquireVsCodeApi().postMessage → 扩展宿主；
 *     宿主 response/event（HostMessage Envelope）→ iframe.contentWindow.postMessage。
 * 避免「dev 模式 iframe 无桥 → 渲染进程落入浏览器 Web Serial 路径 →
 * navigator.serial.requestPort() 被 Webview 权限策略拒绝」的问题。
 *
 * 主题颜色中继：CSS 变量不跨 iframe 文档，dev 下共享 UI 拿不到
 * --vscode-*。本主 frame 拥有这些变量，向 iframe 下发（{source:"mamep-theme-relay",
 * type:"theme-colors"}，非 HostMessage Envelope 形状，不会被 isHostEnvelope 误转发回宿主）：
 *   - 主 frame 加载完成时下发一次；
 *   - 转发 color-theme-changed Envelope 给 iframe 时顺带重下发；
 *   - 响应 iframe 的 theme-colors-request（闭合「主 frame 先跑、iframe 桥后装」竞态）。
 * 变量清单与 packages/presentation/ui-theme/src/theme-colors.ts 的 VSCODE_CSS_VAR_NAMES 同源。
 */
import { VSCODE_CSS_VAR_NAMES } from "@mamep2026/ui-theme/theme-colors";
import type { HostThemeKind } from "./host-theme";

export interface DevHtmlOptions {
  /** Vite dev server 地址（如 http://localhost:5173），尾斜杠可带可不带。 */
  devUrl: string;
  /**
   * 编辑器当前主题。经 iframe 查询参数 `mamepHostTheme` 传给 dev 页面，由
   * apps/web 的 dev 变换写入根 `<html data-mamep-host-theme>`（与生产注入等价）。
   */
  theme?: HostThemeKind;
  language?: "en-US" | "zh-CN";
}

export function getDevHtml({ devUrl, theme, language }: DevHtmlOptions): string {
  const devOrigin = devUrl.replace(/\/+$/, "");
  let frameQuery =
    theme === undefined
      ? "mamepVscode=1"
      : `mamepVscode=1&mamepHostTheme=${theme}`;
  if (language) frameQuery += `&mamepLanguage=${language}`;
  // 主 frame 只承载 iframe + 内联中继脚本（acquireVsCodeApi 仅在 Webview 主 frame 可用）；
  // 应用在 iframe 内（Vite index.html 自带 CSP 场景），主 frame 无需放行 dev server 脚本源。
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    `frame-src ${devOrigin} http://localhost:*`,
  ].join("; ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <style>
    html,
    body {
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
    }
    iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: none;
    }
  </style>
</head>
<body>
  <iframe id="app" src="${devOrigin}/?${frameQuery}"></iframe>
  <script>
    (function () {
      var vscode = acquireVsCodeApi();
      var iframe = document.getElementById("app");
      /** 需要同步给 iframe 的 --vscode-* 变量清单（与 ui-theme 同源）。 */
      var THEME_VARS = ${JSON.stringify(VSCODE_CSS_VAR_NAMES)};
      /** 读取主 frame 的主题色并经 postMessage 下发给 iframe（非 HostMessage Envelope）。 */
      function relayThemeColors() {
        var cs = getComputedStyle(document.documentElement);
        var colors = {};
        for (var i = 0; i < THEME_VARS.length; i++) {
          var v = cs.getPropertyValue(THEME_VARS[i]);
          if (v) colors[THEME_VARS[i]] = v;
        }
        iframe.contentWindow.postMessage(
          { source: "mamep-theme-relay", type: "theme-colors", colors: colors },
          "*"
        );
      }
      /** HostMessage v0 Envelope 判定（请求/响应/事件都带 protocolVersion + type）。 */
      function isHostEnvelope(data) {
        return (
          data !== null &&
          typeof data === "object" &&
          typeof data.protocolVersion === "number" &&
          typeof data.type === "string"
        );
      }
      window.addEventListener("message", function (e) {
        // iframe → 扩展宿主。
        if (e.source === iframe.contentWindow) {
          // iframe 请求主题颜色：主 frame 直接响应，不上行宿主（避免非 Envelope 被解析）。
          if (
            e.data &&
            e.data.source === "mamep-theme-relay" &&
            e.data.type === "theme-colors-request"
          ) {
            relayThemeColors();
            return;
          }
          vscode.postMessage(e.data);
          return;
        }
        // 宿主 → iframe（response/error/event Envelope）。
        if (isHostEnvelope(e.data) || (e.data && e.data.channel === "simulation" && e.data.version === 1)) {
          // 主题变化事件转发时顺带同步最新主题色（iframe 重读变量即生效）。
          if (e.data.kind === "color-theme-changed") {
            relayThemeColors();
          }
          iframe.contentWindow.postMessage(e.data, "*");
        }
      });
      // 初始下发（iframe 的请求响应兜底，见 vscode-dev-bridge.ts）。
      relayThemeColors();
    })();
  </script>
</body>
</html>`;
}
