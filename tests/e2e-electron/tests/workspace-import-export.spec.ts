/**
 * Electron production smoke for workspace file ports.
 * Uses the real preload bridge, IPC and Main filesystem through window.mamepHost.
 * Native dialogs return controlled paths; cancellation must return content:null.
 * Field roundtrips run in workspace Schema tests; browser E2E covers the UI flow.
 */
import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";
import os from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import { expectNoConsoleErrors } from "../no-console-guard";

const require = createRequire(import.meta.url);
/** 仓库根目录（本文件位于 tests/e2e-electron/tests/）。 */
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const EXPORT_PATH = path.join(
  os.tmpdir(),
  `mamep-e2e-workspace-export-${Date.now()}.json`,
);
const IMPORT_PATH = path.join(
  os.tmpdir(),
  `mamep-e2e-workspace-import-${Date.now()}.json`,
);

/** preload 白名单桥的调用面（本测试用到的部分）。 */

let app: ElectronApplication;
let page: Page;
const consoleErrors: string[] = [];

test.beforeAll(async () => {
  app = await _electron.launch({
    executablePath: require("electron"),
    args: ["dist-electron/main.js"],
    cwd: REPO_ROOT,
  });
  page = await app.firstWindow();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1500);

  // 桩替换系统对话框：保存→EXPORT_PATH，打开→IMPORT_PATH（Electron 主进程 dialog）。
  await app.evaluate(
    async ({ dialog }, paths) => {
      (dialog as unknown as { showSaveDialog: unknown }).showSaveDialog =
        async () => ({ canceled: false, filePath: paths.exportPath });
      (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog =
        async () => ({ canceled: false, filePaths: [paths.importPath] });
    },
    { exportPath: EXPORT_PATH, importPath: IMPORT_PATH },
  );
});

test.afterAll(async () => {
  await app.close();
  expectNoConsoleErrors(consoleErrors);
});

/** 在渲染进程内调用白名单桥方法（函数无法跨 evaluate 克隆，须在页面内执行）。 */
function callBridge(
  method: "saveTextFile" | "openTextFile",
  ...args: unknown[]
): Promise<unknown> {
  return page.evaluate(
    ({ method: m, args: a }) => {
      const host = (
        window as unknown as {
          mamepHost?: Record<
            string,
            (...callArgs: unknown[]) => Promise<unknown>
          >;
        }
      ).mamepHost;
      if (host === undefined) throw new Error("mamepHost missing");
      const fn = host[m];
      if (typeof fn !== "function") throw new Error(`bridge.${m} missing`);
      return fn(...(a as unknown[]));
    },
    { method, args },
  );
}

test("save-text-file 落盘工作区导出文件（主进程 dialog+fs 路径）", async () => {
  const content = JSON.stringify({
    schemaVersion: 4,
    name: "Workspace",
    sheets: [],
    connectionProfiles: [],
  });
  const result = (await callBridge("saveTextFile", {
    suggestedName: "mamep-workspace-e2e.json",
    content,
    mimeType: "application/json",
  })) as {
    ok: boolean;
    value?: { saved: boolean; filePath: string | null };
  };
  expect(result.ok).toBe(true);
  expect(result.value?.saved).toBe(true);
  // 主进程实际写盘。
  const written = await readFile(EXPORT_PATH, "utf8");
  expect(JSON.parse(written).name).toBe("Workspace");
});

test("open-text-file 读取工作区文件（主进程 dialog+fs 路径），用户取消返回 content:null 非错误", async () => {
  // 准备导入文件。
  await writeFile(
    IMPORT_PATH,
    JSON.stringify({ schemaVersion: 4, name: "ImportedByOpen", sheets: [] }),
    "utf8",
  );
  const read = (await callBridge("openTextFile", {
    suggestedName: "mamep-workspace.json",
  })) as { ok: boolean; value?: { content: string | null } };
  expect(read.ok).toBe(true);
  expect(read.value?.content).toContain("ImportedByOpen");

  // 用户取消：桩返回取消 → content:null（非错误）。
  await app.evaluate(async ({ dialog }) => {
    (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog =
      async () => ({ canceled: true, filePaths: [] });
  });
  const cancelled = (await callBridge("openTextFile")) as {
    ok: boolean;
    value?: { content: string | null };
  };
  expect(cancelled.ok).toBe(true);
  expect(cancelled.value?.content).toBeNull();
});
