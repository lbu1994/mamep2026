import { openTextFileHints } from "@mamep2026/platform-api";
import { createMamepError, fail, ok } from "@mamep2026/domain";
import {
  type HostErrorMessage,
  type HostRequestMessage,
  type HostResponseMessage,
  type WorkspaceLoadResponse,
} from "@mamep2026/platform-api";
import { parseWorkspace, serializeWorkspace } from "@mamep2026/workspace";
import { type IpcDeps, sessionResult } from "./responses";

export async function handleFiles(
  message: Extract<HostRequestMessage, { kind: "save-text-file" | "open-text-file" }>,
  deps: IpcDeps,
): Promise<HostResponseMessage | HostErrorMessage> {
  switch (message.kind) {
    case "save-text-file":
      // 通信日志 CSV 导出：主进程弹保存对话框落盘（取消=ok({saved:false})）。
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
      // 工作区导入：主进程弹打开对话框读 UTF-8 文本（取消=ok({content:null})）。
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
      return sessionResult(message, async () => {
        if (message.payload.action === "export") {
          const result = await deps.workspace.exportRecovery?.();
          if (result === undefined)
            return fail(
              createMamepError({
                code: "PERSISTENCE_RECOVERY_UNAVAILABLE",
                category: "persistence",
                severity: "error",
                retryable: false,
                userMessageKey: "errors.persistenceError",
                technicalMessage: "Recovery export is unavailable",
              }),
            );
          if (!result.ok) return result;
          return ok({
            content: result.value,
            recoveryInfo: deps.workspace.getRecoveryInfo(),
          } satisfies WorkspaceLoadResponse);
        }
        const result = await deps.workspace.recover?.();
        if (result === undefined)
          return fail(
            createMamepError({
              code: "PERSISTENCE_RECOVERY_UNAVAILABLE",
              category: "persistence",
              severity: "error",
              retryable: false,
              userMessageKey: "errors.persistenceError",
              technicalMessage: "Recovery is unavailable",
            }),
          );
        if (!result.ok) return result;
        return ok({
          content: serializeWorkspace(result.value),
          recoveryInfo: deps.workspace.getRecoveryInfo(),
        } satisfies WorkspaceLoadResponse);
      });
    case "workspace-load":
      // Electron 文件持久化：主进程文件仓储 load → 序列化 JSON 字符串。
      // recoveryInfo：旁路返回最近一次加载的恢复元数据（备份恢复等）。
      return sessionResult(message, async () => {
        const result = await deps.workspace.load();
        if (!result.ok) return result;
        return ok({
          content: serializeWorkspace(result.value),
          recoveryInfo: deps.workspace.getRecoveryInfo(),
        } satisfies WorkspaceLoadResponse);
      });
    case "workspace-save":
      // Electron 文件持久化：content 为序列化 JSON 字符串，
      // 先 JSON.parse + parseWorkspace 校验再原子落盘（非法 JSON = 校验错误）。
      return sessionResult(message, async () => {
        let data: unknown;
        try {
          data = JSON.parse(message.payload.content);
        } catch {
          return fail(
            createMamepError({
              code: "WORKSPACE_SCHEMA_INVALID",
              category: "persistence",
              severity: "error",
              retryable: false,
              userMessageKey: "errors.workspaceSchemaInvalid",
              technicalMessage: "workspace content is not valid JSON",
            }),
          );
        }
        const parsed = parseWorkspace(data);
        if (!parsed.ok) return parsed;
        return deps.workspace.save(parsed.value);
      });
    case "workspace-clear":
      // Electron 文件持久化：清除主文件与备份。
      return sessionResult(message, () => deps.workspace.clear());
    case "workspace-create-backup":
      // 崩溃后状态恢复：当前工作区文件轮转为 .bak（§19.1 createBackup）。
      return sessionResult(message, () => deps.workspace.createBackup());
  }
}
