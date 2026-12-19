import * as assert from "assert";
import { vscode } from "../vscode-api";
import * as fs from "node:fs/promises";
import { RTU_ROUTE, sleep, rpcEnvelope, sessionStats, rtuProfile, registerRow } from "./helpers";

/**
 * 工作区导入导出闭环（PRD §8.3 P1 方案 A）：经真实 HostMessage RPC
 * 路径验证 save-text-file / open-text-file 全链路（白名单 + Zod 校验 + ipc 分发 →
 * Extension Host 假对话框 → workspace.fs 真实读写）。@vscode/test-electron 测试宿主与扩展
 * 宿主为不同进程、无法桩替换 vscode.window 对话框，故由 run-e2e.mjs 注入 MAMEP_FAKE_DIALOG=1
 * 门控扩展宿主走固定路径假对话框（与 MAMEP_FAKE_SERIAL/TCP 同模式），路径经环境变量暴露。
 */
export async function runWorkspaceFileLoop(): Promise<void> {
  const openPath = process.env.MAMEP_FAKE_DIALOG_OPEN_PATH ?? "";
  const savePath = process.env.MAMEP_FAKE_DIALOG_SAVE_PATH ?? "";
  assert.ok(
    openPath.length > 0 && savePath.length > 0,
    "fake dialog env paths should be set by run-e2e.mjs (MAMEP_FAKE_DIALOG=1)",
  );

  try {
    // 1. open-text-file：先写假对话框读取文件，再经 RPC 读回 → content 一致。
    const openContent = JSON.stringify({
      schemaVersion: 4,
      name: "VSCodeFakeOpen",
      sheets: [],
      connectionProfiles: [],
    });
    await fs.writeFile(openPath, openContent, "utf8");
    const read = await rpcEnvelope("open-text-file", {
      suggestedName: "mamep-workspace.json",
    });
    assert.strictEqual(read.type, "response", "open-text-file should succeed");
    assert.strictEqual(
      (read.payload as { content: string | null }).content,
      openContent,
      "open-text-file should return the fake dialog file content",
    );

    // 2. save-text-file：经 RPC 写假对话框路径 → 返回路径 + 读回文件内容一致。
    const saveContent = JSON.stringify({
      schemaVersion: 4,
      name: "VSCodeFakeSave",
      sheets: [],
      connectionProfiles: [],
    });
    const saved = await rpcEnvelope("save-text-file", {
      suggestedName: "mamep-workspace.json",
      content: saveContent,
      mimeType: "application/json",
    });
    assert.strictEqual(saved.type, "response", "save-text-file should succeed");
    assert.strictEqual(
      (saved.payload as { saved: boolean }).saved,
      true,
      "save-text-file should report saved",
    );
    assert.strictEqual(
      (saved.payload as { filePath: string | null }).filePath,
      savePath,
      "save-text-file should report the fake dialog save path",
    );
    assert.strictEqual(
      await fs.readFile(savePath, "utf8"),
      saveContent,
      "extension host should write the exported content to disk",
    );

    // 3. 取消语义：删除假对话框读取文件（= 用户取消）→ content:null（非错误）。
    await fs.rm(openPath, { force: true });
    const cancelled = await rpcEnvelope("open-text-file");
    assert.strictEqual(cancelled.type, "response", "cancelled open should be a non-error response");
    assert.strictEqual(
      (cancelled.payload as { content: string | null }).content,
      null,
      "missing fake dialog file should map to content:null (cancel)",
    );
  } finally {
    await fs.rm(openPath, { force: true }).catch(() => undefined);
    await fs.rm(savePath, { force: true }).catch(() => undefined);
  }
}

/**
 * 面板关闭释放（Webview 关闭即断开，用户决策）：连接 → 关闭面板 → 会话释放
 * （串口不残留占用）→ 重新连接成功。
 */
export async function runPanelCloseRelease(): Promise<void> {
  await vscode.commands.executeCommand("mamep2026.openMainPanel");
  await sleep(300);
  const panel = (await vscode.commands.executeCommand("mamep2026.debug:getPanel")) as
    vscode.WebviewPanel | undefined;
  assert.ok(panel !== undefined, "panel should be open");

  const connect = await rpcEnvelope("session-connect", {
    portId: "FAKE-1",
    profile: rtuProfile(),
    slaveAddress: 1,
  });
  assert.strictEqual(connect.type, "response", "connect before close");

  // Hide the real Webview behind another editor; host communication must continue.
  const editor = await vscode.workspace.openTextDocument({ content: "Lifecycle regression" });
  await vscode.window.showTextDocument(editor, vscode.ViewColumn.One);
  assert.strictEqual(panel.visible, false, "editor switch must hide the panel");
  assert.deepStrictEqual((await rpcEnvelope("session-get-state")).payload, {
    connectionState: "connected",
  });
  assert.strictEqual(
    (await rpcEnvelope("session-read-row", { row: registerRow(1, ""), route: RTU_ROUTE })).type,
    "response",
  );
  panel.reveal(vscode.ViewColumn.One);

  assert.strictEqual(
    (
      await rpcEnvelope("session-update-polling-targets", {
        rows: [{ key: "lifecycle-poll", sheetId: "lifecycle-sheet", address: 1, route: RTU_ROUTE }],
      })
    ).type,
    "response",
  );
  assert.strictEqual(
    (
      await rpcEnvelope("session-trace-start", {
        key: "lifecycle-trace",
        address: 2,
        speedMs: 50,
        route: RTU_ROUTE,
      })
    ).type,
    "response",
  );
  const beforeRunning = await sessionStats();
  await sleep(200);
  assert.ok(
    (await sessionStats()).requestFrames > beforeRunning.requestFrames,
    "continuous tasks must send before close",
  );

  await panel.dispose();
  await sleep(300);

  assert.deepStrictEqual((await rpcEnvelope("session-get-state")).payload, {
    connectionState: "disconnected",
  });
  const afterClose = await sessionStats();
  await vscode.commands.executeCommand("mamep2026.openMainPanel");
  await sleep(300);
  assert.deepStrictEqual((await rpcEnvelope("session-get-state")).payload, {
    connectionState: "disconnected",
  });
  assert.deepStrictEqual(
    await sessionStats(),
    afterClose,
    "reopened panel must remain offline and silent",
  );

  // 关闭面板后会话已释放：重新连接应成功（串口未被占用 EBUSY）。
  const reconnect = await rpcEnvelope("session-connect", {
    portId: "FAKE-1",
    profile: rtuProfile(),
    slaveAddress: 1,
  });
  assert.strictEqual(
    reconnect.type,
    "response",
    "reconnect after panel close should succeed (session released)",
  );
  const afterReconnect = await sessionStats();
  await sleep(200);
  assert.deepStrictEqual(
    await sessionStats(),
    afterReconnect,
    "old polling and Trace must not restart on reconnect",
  );
  await rpcEnvelope("session-disconnect");
}
