import { openTextFileHints } from "@mamep2026/platform-api";
import {
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
} from "@mamep2026/platform-api";
import { type IpcDeps, sessionResult } from "./responses";

export async function handleFiles(
  message: Extract<HostRequestMessage, { kind: "save-text-file" | "open-text-file" }>,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "save-text-file":
      // 通信日志 CSV 导出：Extension Host 弹保存对话框 + workspace.fs 落盘。
      // 显式构造 payload：exactOptionalPropertyTypes 下 Zod 可选字段是 `?: T | undefined`。
      return sessionResult(message, () =>
        deps.saveTextFile({
          suggestedName: message.payload.suggestedName,
          content: message.payload.content,
          ...(message.payload.encoding !== undefined ? { encoding: message.payload.encoding } : {}),
          ...(message.payload.mimeType !== undefined ? { mimeType: message.payload.mimeType } : {}),
        }),
      );
    case "open-text-file":
      // 工作区导入：Extension Host 弹打开对话框读 UTF-8 文本（取消=ok({content:null})）。
      return sessionResult(message, () =>
        deps.openTextFile(
          message.payload.format || message.payload.suggestedName !== undefined
            ? openTextFileHints(message.payload)
            : undefined,
        ),
      );
  }
}

export async function handleWorkspace(
  message: Extract<
    HostRequestMessage,
    {
      kind:
        | "workspace-recovery"
        | "workspace-load"
        | "workspace-save"
        | "workspace-clear"
        | "workspace-create-backup";
    }
  >,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "workspace-recovery":
      return sessionResult(message, () => deps.workspace.recover(message.payload.action));
    case "workspace-load":
      return sessionResult(message, () => deps.workspace.load());
    case "workspace-save":
      return sessionResult(message, () => deps.workspace.save(message.payload.content));
    case "workspace-clear":
      return sessionResult(message, () => deps.workspace.clear());
    case "workspace-create-backup":
      return sessionResult(message, () => deps.workspace.createBackup());
  }
}
