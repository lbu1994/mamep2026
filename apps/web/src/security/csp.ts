/**
 * 生产构建 CSP（docs/TECH_DESIGN.md §22.1、§22.4）。
 *
 * 由 `vite.config.ts` 的 `injectCspMeta()` 在 build 阶段注入到 `index.html` 的 `<meta>`
 * （dev 不注入以保留 HMR）。浏览器 / Electron / VSCode 渲染器 / Android 四端产物共用同一份策略。
 *
 * **`worker-src 'self' blob:` 与 `script-src 'self' blob:` 都是必需的**（
 *  补齐 `script-src`）：
 * 插件隔离运行时经 `new Worker(URL.createObjectURL(blob))` 加载单文件 JS 插件，同进程路径经
 * `import(blobUrl)` 加载 entry（`packages/platform/platform-web/src/plugin/plugin-remote-runtime.ts` /
 * `plugin-local-runtime.ts`）。CSP 的 `worker-src` 在缺失时依次回退 `child-src` →
 * `script-src` → `default-src`，而 `'self'` **不匹配** `blob:`；**但 worker 内部的动态
 * `import()`（以及文档内的同进程加载）由 `script-src` 管控** —— 仅放行 `worker-src` 仍会在
 * Worker 内 import blob entry 时被 `script-src 'self'` 拦截（实测报错：Loading the script
 * 'blob:。' violates 。 "script-src 'self'"）。故两条指令都需 `blob:`。
 * （dev 不注入 CSP，故此类问题只在打包产物暴露。）
 *
 * **首屏主题前置脚本**（`boot-theme-script.ts`）是另一条精确授权的内联脚本：其 SHA-256
 * 由 `vite.config.ts` 在构建期从同一份源码计算后作为 `scriptHashes` 传入。不得为它放宽为
 * `'unsafe-inline'`；VSCode Webview 的 CSP 会从这份策略中原样保留 hash（见 `prod-csp.ts`）。
 */
import { PLUGIN_SANDBOX_LOADER_HASH } from "@mamep2026/platform-web/plugin-sandbox-loader";

/**
 * @param scriptHashes 额外授权的内联脚本哈希（不带引号，形如 `sha256-...`）。
 */
export function buildWebCsp(scriptHashes: readonly string[] = []): string {
  const inlineScriptSources = [PLUGIN_SANDBOX_LOADER_HASH, ...scriptHashes].map(
    (hash) => `'${hash}'`,
  );
  return [
    "default-src 'self'",
    // 插件 entry 经 blob: URL 动态 import（同进程加载 / Worker 内加载）。
    // Permit only the fixed sandbox loader and the boot theme script as inline scripts.
    `script-src 'self' blob: 'wasm-unsafe-eval' ${inlineScriptSources.join(" ")}`,
    // 插件 Blob Worker（无此指令则回退到 script-src 'self'，blob: 被拦截）。
    "worker-src 'self' blob:",
    // antd CSS-in-JS 依赖内联 <style>，必须放行 unsafe-inline。
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
  ].join("; ");
}
