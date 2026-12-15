import { describe, expect, it } from "vitest";
import { buildWebviewCsp } from "./prod-csp";

/**
 * VSCode 生产 Webview CSP 回归保护（补齐 script-src）。
 * 重点是两条 blob: 放行：`worker-src 。 blob:` 与 `script-src 。 blob:`（插件 entry 动态 import）。
 */
describe("buildWebviewCsp (docs/TECH_DESIGN.md §22.2)", () => {
  const CSP_SOURCE = "vscode-webview://abc";

  it("preserves only exact SHA-256 script hashes from the bundled policy", () => {
    const hash = `sha256-${"A".repeat(43)}=`;
    const csp = buildWebviewCsp(
      CSP_SOURCE,
      `default-src 'none'; script-src 'self' '${hash}' 'unsafe-inline' https://external.invalid; style-src 'sha256-${"B".repeat(43)}='`,
    );
    const script = csp
      .split("; ")
      .find((entry) => entry.startsWith("script-src "));
    expect(script).toBe(`script-src ${CSP_SOURCE} 'self' blob: '${hash}'`);
  });

  it("保留首屏主题前置脚本 hash（与插件 loader hash 并存，且不放开 unsafe-inline）", () => {
    const pluginHash = `sha256-${"P".repeat(43)}=`;
    const bootHash = `sha256-${"T".repeat(43)}=`;
    const csp = buildWebviewCsp(
      CSP_SOURCE,
      `default-src 'self'; script-src 'self' blob: '${pluginHash}' '${bootHash}'; worker-src 'self' blob:`,
    );
    const script = csp
      .split("; ")
      .find((entry) => entry.startsWith("script-src "));
    expect(script).toBe(
      `script-src ${CSP_SOURCE} 'self' blob: '${pluginHash}' '${bootHash}'`,
    );
    expect(script).not.toContain("unsafe-inline");
  });

  it("放行 Blob Worker（插件隔离运行时）", () => {
    const workerSrc = buildWebviewCsp(CSP_SOURCE)
      .split("; ")
      .find((directive) => directive.startsWith("worker-src "));

    expect(workerSrc).toBe(`worker-src ${CSP_SOURCE} 'self' blob:`);
  });

  it("放行 blob: 脚本（插件 entry 动态 import）", () => {
    const scriptSrc = buildWebviewCsp(CSP_SOURCE)
      .split("; ")
      .find((directive) => directive.startsWith("script-src "));

    expect(scriptSrc).toBe(`script-src ${CSP_SOURCE} 'self' blob:`);
  });

  it("资源源使用 webview.cspSource 并保留基线指令", () => {
    const csp = buildWebviewCsp(CSP_SOURCE);

    expect(csp).toContain(`default-src ${CSP_SOURCE} 'self'`);
    expect(csp).toContain(`script-src ${CSP_SOURCE} 'self' blob:`);
    expect(csp).toContain(`style-src ${CSP_SOURCE} 'self' 'unsafe-inline'`);
    // 不放开内联脚本。
    expect(csp).not.toContain("script-src 'unsafe-inline'");
  });
});

it("preserves the renderer's WASM policy without enabling string evaluation", () => {
  const csp = buildWebviewCsp(
    "https://example.test",
    "script-src 'self' blob: 'wasm-unsafe-eval'",
  );
  expect(csp).toContain("'wasm-unsafe-eval'");
  expect(csp).not.toContain("'unsafe-eval'");
});
