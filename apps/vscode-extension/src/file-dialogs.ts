import * as vscode from "vscode";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import { fakeDialogPaths, fakeOpenTextFile, fakeSaveTextFile } from "./dev-fake-dialog";
import { type IpcDeps } from "./ipc";

export function fileDialogs(isDev: boolean): Pick<IpcDeps, "saveTextFile" | "openTextFile"> {
  return {
    // 通信日志 CSV 导出（save-text-file）：保存对话框 + workspace.fs 落盘。
    saveTextFile: async (options) => {
      // dev/e2e 假文件对话框（MAMEP_FAKE_DIALOG=1 && isDev 方案 A）：
      // 写入固定路径，使工作区导入导出闭环可确定性自动化（测试宿主无法桩替换真实对话框）。
      if (isDev && process.env.MAMEP_FAKE_DIALOG === "1") {
        if (options.encoding === "base64") {
          await vscode.workspace.fs.writeFile(
            vscode.Uri.file(fakeDialogPaths().savePath),
            Buffer.from(options.content, "base64"),
          );
          return ok({ saved: true, filePath: fakeDialogPaths().savePath });
        }
        return fakeSaveTextFile(fakeDialogPaths().savePath, options.content);
      }
      try {
        const uri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file(options.suggestedName),
          filters: { "Trace files": [options.suggestedName.split(".").at(-1) ?? "csv"], "All Files": ["*"] },
        });
        if (uri === undefined) {
          // 用户取消保存对话框：非错误。
          return ok({ saved: false, filePath: null });
        }
        await vscode.workspace.fs.writeFile(
          uri,
          Buffer.from(options.content, options.encoding ?? "utf8"),
        );
        return ok({ saved: true, filePath: uri.fsPath });
      } catch (cause) {
        return fail(
          createMamepError({
            code: "SAVE_TEXT_FILE_FAILED",
            category: "persistence",
            userMessageKey: "panel.exportFailed",
            technicalMessage: cause instanceof Error ? cause.message : String(cause),
          }),
        );
      }
    },
    // 工作区导入（open-text-file）：打开对话框 + workspace.fs 读 UTF-8 文本。
    openTextFile: async (options) => {
      // dev/e2e 假文件对话框（MAMEP_FAKE_DIALOG=1 && isDev 方案 A）：
      // 读固定路径；文件不存在 = 用户取消（content:null 非错误）。
      if (isDev && process.env.MAMEP_FAKE_DIALOG === "1") {
        return fakeOpenTextFile(fakeDialogPaths().openPath);
      }
      try {
        const uri = await vscode.window.showOpenDialog({
          defaultUri: vscode.Uri.file(options?.suggestedName ?? ""),
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          openLabel: options?.format === "csv" ? "Import CSV" : "Import workspace",
          filters: options?.format === "csv" ? { CSV: ["csv"] } : { JSON: ["json"], "All Files": ["*"] },
        });
        if (uri === undefined || uri.length === 0) {
          // 用户取消打开对话框：非错误。
          return ok({ content: null });
        }
        const file = uri[0];
        if (!file) return ok({ content: null });
        if (options?.format === "csv") {
          const fileName = file.path.split("/").pop();
          if (!fileName?.toLowerCase().endsWith(".csv") || (await vscode.workspace.fs.stat(file)).size > 16 * 1024 * 1024)
            throw new Error("Expected a CSV file up to 16 MiB.");
          const content = new TextDecoder("utf-8", { fatal: true }).decode(await vscode.workspace.fs.readFile(file));
          return ok({ content, fileName });
        }
        const bytes = await vscode.workspace.fs.readFile(file);
        return ok({ content: Buffer.from(bytes).toString("utf8") });
      } catch (cause) {
        return fail(
          createMamepError({
            code: "OPEN_TEXT_FILE_FAILED",
            category: "persistence",
            userMessageKey: "workspace.importFailed",
            technicalMessage: cause instanceof Error ? cause.message : String(cause),
          }),
        );
      }
    },
  };
}
