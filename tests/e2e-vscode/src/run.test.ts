/**
 * VSCode 端骨架 e2e（真实 VSCode + 扩展，生产构建路径）：
 * 1) 激活 → 命令 mamep2026.openMainPanel 打开主面板；
 * 2) Webview 生产 HTML：asWebviewUri 资源 + bridge 注入 + CSP style-src + 不含 dev server；
 * 3) Webview 内 bridge 启动后向上发送 get-color-theme request（HostMessage v0 类型化 RPC
 *    上行，VscodeAppHost 初始化主题的真实路径）——扩展宿主 handleVscodeInvoke 已接
 *    onDidReceiveMessage 并响应（响应/错误路径由 apps/vscode-extension/src/ipc.test.ts 覆盖）。
 * 运行：pnpm test:e2e:vscode（自动先 build:vscode）。
 */
import * as assert from "assert";
import { vscode } from "./vscode-api";
import { VIEW_TYPE, sleep } from "./loops/helpers";
import { runRtuLoop, runBasicTableLoop, runRangeMultiLoop } from "./loops/session";
import { runTcpLoop, runUnitIdLoop, runBatchCancelLoop, runReconnectLoop } from "./loops/tcp";
import { runWorkspaceFileLoop, runPanelCloseRelease } from "./loops/workspace";
import { runPluginHostLoop } from "./loops/plugin";

export async function run(): Promise<void> {
  await vscode.commands.executeCommand("mamep2026.openMainPanel");
  await sleep(500);

  // 2. dev 探针取面板引用（extensionDevelopmentPath → ExtensionMode.Development）。
  const panel = (await vscode.commands.executeCommand("mamep2026.debug:getPanel")) as
    vscode.WebviewPanel | undefined;
  assert.ok(
    panel !== undefined,
    "mamep2026.debug:getPanel should return the main panel in development mode",
  );
  assert.strictEqual(panel.viewType, VIEW_TYPE);

  // 3. 生产 HTML 断言：资源已重写为 asWebviewUri（scheme 与 VSCode 版本相关，不断言具体 scheme）
  //    + bridge 注入 + CSP style-src + 无裸相对路径 + 不引用 dev server。
  const html = panel.webview.html;
  assert.ok(
    html.includes("dist/media"),
    "assets should be rewritten to webview resource URIs (asWebviewUri)",
  );
  assert.ok(
    html.includes("vscode-bridge.js"),
    "webview bridge script should be injected before the module script",
  );
  assert.ok(
    html.includes("style-src") && html.includes("'unsafe-inline'"),
    "CSP should allow inline styles (antd CSS-in-JS)",
  );
  assert.ok(!html.includes('src="./assets/'), "assets should not use bare relative paths");
  assert.ok(
    !html.includes("localhost:5173"),
    "production html should not reference the dev server",
  );

  // 4. Webview bridge 启动后向上发送类型化 RPC request（VscodeAppHost 初始化主题）。
  //    缓冲式监听：面板创建后立即挂接，避免漏掉早期到达的消息。
  const rpcSeen = await new Promise<boolean>((resolve) => {
    const seen = new Set<string>();
    const timeout = setTimeout(() => resolve(seen.size > 0), 30_000);
    const sub = panel.webview.onDidReceiveMessage((raw: unknown) => {
      const msg = raw as { type?: string; kind?: string };
      if (msg.type === "request" && typeof msg.kind === "string") {
        seen.add(msg.kind);
      }
      if (msg.kind === "get-color-theme" || msg.kind === "get-capabilities") {
        clearTimeout(timeout);
        sub.dispose();
        resolve(true);
      }
    });
  });
  assert.ok(
    rpcSeen,
    "webview should send a typed RPC request (get-color-theme / get-capabilities)",
  );

  if (process.env.MAMEP_E2E_SCOPE === "lifecycle") {
    await runPanelCloseRelease();
    const extension = vscode.extensions.all.find(
      (candidate) => candidate.packageJSON.name === "@mamep2026/vscode-extension",
    );
    assert.ok(extension, "extension must be registered");
    const entry = (await import(`${extension.extensionPath}/dist/extension.js`)) as {
      deactivate(): Promise<void>;
    };
    await entry.deactivate();
    console.log(
      "[lifecycle] real Webview hide, close, reopen, task cleanup and awaited deactivation passed",
    );
    return;
  }

  // 5. VSCode RTU 闭环（硬性 P0）：枚举 → 连接 → 写 → 读 → 断开。
  await runRtuLoop();

  // 5.1 基础表 codec 闭环：session-connect protocol → FC01/FC0F。
  await runBasicTableLoop();

  // 5.25 多寄存器范围行闭环：连接 → 多值写 → 多值读 → 断开。
  await runRangeMultiLoop();

  // 6. VSCode TCP 闭环：连接 → 写 → 读 → 断开。
  await runTcpLoop();

  // 6.25 TCP Unit ID 会话内动态修改：session-set-unit-id → 写 → 读。
  await runUnitIdLoop();

  // 6.5 远程批任务取消：session-batch-read → 中途 cancel → cancelledCount > 0。
  await runBatchCancelLoop();

  // 6.75 TCP 自动重连：断线 → 自动重连成功 → 读写仍可用。
  await runReconnectLoop();

  // 6.75 工作区导入导出闭环（PRD §8.3 P1）：save-text-file / open-text-file。
  await runWorkspaceFileLoop();

  // 7. 面板关闭释放：连接 → 关闭面板 → 会话释放 → 可重连。
  await runPanelCloseRelease();

  // 重开的 Webview 会在启动恢复后写回插件快照。先关闭它，避免覆盖下一个用例的宿主 RPC 写入。
  const reopened = await vscode.commands.executeCommand<vscode.WebviewPanel | undefined>(
    "mamep2026.debug:getPanel",
  );
  assert.ok(reopened, "panel should be open after reconnect");
  reopened.dispose();
  assert.strictEqual(await vscode.commands.executeCommand("mamep2026.debug:getPanel"), undefined);

  // 8. 宿主侧插件执行面：安装同进程插件 → 地址变换在 Extension Host 生效 → 卸载后不再生效。
  //    置于最后：本用例会改写插件存储（已自行清理，避免影响其它用例）。
  await runPluginHostLoop();
}
