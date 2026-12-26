import { environmentLanguage } from "../../bootstrap/environment";
import { openBrowserBinaryFile } from "@mamep2026/platform-web";
import type { Result, Workspace, WorkspaceRecoveryInfo } from "@mamep2026/domain";
import { createEmptyWorkspace, createMamepError, defaultConfig, fail, ok } from "@mamep2026/domain";
import type {
  OpenTextFileResponse,
  SaveTextFileResponse,
  PluginContributionQueryResponse,
  PluginRpcPayload,
  PluginRuntimeLoadPayload,
  PluginRuntimeUnloadPayload,
} from "@mamep2026/platform-api";
import type { SaveStatus } from "@mamep2026/workspace";
import { createMockScenarioRows } from "@mamep2026/platform-web";
import { clipboardUnavailableError, pluginRuntimeUnavailableError } from "./host-errors";
import { BrowserPluginHost } from "./browser-plugin-host";

export abstract class BrowserWorkspaceHost extends BrowserPluginHost {
  get pickTraceFolder() {
    if (
      !["browser", "winform"].includes(this.platform) ||
      !("showDirectoryPicker" in window) ||
      typeof window.showDirectoryPicker !== "function"
    )
      return undefined;
    const pick: (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> =
      window.showDirectoryPicker.bind(window);
    return async () => {
      const root = await pick({ mode: "readwrite" });
      return async (name: string, content: string, signal: AbortSignal) => {
        if (
          !/^[\p{L}\p{N}_-]{1,80}_\d{8}_\d{6}_\d{3}_T\d{4,12}\.mtrace$/u.test(name) ||
          content.length > 48 * 1024 * 1024
        )
          throw Error("Invalid capture");
        signal.throwIfAborted();
        try {
          await root.getFileHandle(name);
          throw Error("File already exists");
        } catch (error) {
          if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
        }
        signal.throwIfAborted();
        const handle = await root.getFileHandle(name, { create: true });
        const stream = await handle.createWritable();
        try {
          signal.throwIfAborted();
          await stream.write(content);
          signal.throwIfAborted();
        } catch (error) {
          await stream.abort();
          throw error;
        }
        await stream.close();
      };
    };
  }
  traceSources(files: readonly File[]) {
    if (files.length > 512) throw RangeError("Too many files");
    return files.map((file) => {
      if (!(file instanceof File) || !file.size || file.size > 64 * 1024 ** 3)
        throw RangeError("Invalid trace source");
      return {
        name: file.name,
        size: file.size,
        async read(start: number, length: number) {
          if (
            !Number.isSafeInteger(start) ||
            start < 0 ||
            !Number.isSafeInteger(length) ||
            length < 1 ||
            length > 4194304 ||
            start + length > file.size
          )
            throw RangeError("Invalid trace range");
          return new Uint8Array(await file.slice(start, start + length).arrayBuffer());
        },
      };
    });
  }
  get saveTraceGroup() {
    if (
      this.platform !== "browser" ||
      !("showDirectoryPicker" in window) ||
      typeof window.showDirectoryPicker !== "function"
    )
      return undefined;
    const pick: (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> =
      window.showDirectoryPicker.bind(window);
    return async (files: readonly { suggestedName: string; content: string }[], signal: AbortSignal) => {
      let completed = 0;
      try {
        if (
          (files.length !== 1 && files.length < 3) ||
          files.length > 4 ||
          files.some(
            (file) =>
              !/^[\p{L}\p{N}_-]{1,80}_\d{8}_\d{6}_\d{3}_T\d{4,12}\.mtrace$/u.test(file.suggestedName) &&
              !/^Trace_[0-9_]+\.(?:(?:events\.|statistics\.)?csv|json|mtrace|mview)$/.test(
                file.suggestedName,
              ),
          )
        )
          return { state: "failed" as const, completed };
        const directory = await pick({ mode: "readwrite" });
        for (const { suggestedName, content } of files) {
          if (signal.aborted) return { state: "cancel" as const, completed };
          try {
            await directory.getFileHandle(suggestedName);
            return { state: "failed" as const, completed };
          } catch (error) {
            if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
          }
          const file = await directory.getFileHandle(suggestedName, { create: true });
          const stream = await file.createWritable();
          try {
            await stream.write(content);
            if (signal.aborted) {
              await stream.abort();
              return { state: "cancel" as const, completed };
            }
          } catch (error) {
            await stream.abort();
            throw error;
          }
          await stream.close();
          completed++;
        }
        return { state: "saved" as const, completed };
      } catch (error) {
        return {
          state:
            error instanceof DOMException && error.name === "AbortError"
              ? ("cancel" as const)
              : ("failed" as const),
          completed,
        };
      }
    };
  }
  async loadWorkspace(): Promise<Result<Workspace>> {
    const retryingRecovery = this.repository.getRecoveryInfo()?.pending === true;
    if (retryingRecovery) {
      this.replacingWorkspace = true;
      this.autoSave.discardPending();
    }
    try {
      const result = await this.repository.load();
      if (result.ok) return ok(this.seedMockDefaultSheet(result.value));
      return result;
    } finally {
      if (retryingRecovery) this.replacingWorkspace = false;
    }
  }

  async recoverWorkspace(): Promise<Result<Workspace>> {
    // Block edits queued while IPC and parsing complete, as well as the old timer.
    this.replacingWorkspace = true;
    this.autoSave.discardPending();
    try {
      const result = await this.repository.recover?.();
      if (result !== undefined) return result;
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
    } finally {
      this.autoSave.discardPending();
      this.replacingWorkspace = false;
    }
  }

  async exportWorkspaceRecovery(): Promise<Result<string>> {
    const result = await this.repository.exportRecovery?.();
    if (result !== undefined) return result;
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
  }

  async resetWorkspace(): Promise<Result<Workspace>> {
    this.autoSave.discardPending();
    const cleared = await this.repository.clear();
    if (!cleared.ok) return cleared;
    const fresh = this.createFreshWorkspace();
    // 立即持久化空工作区，避免刷新后残留旧数据。
    this.autoSave.scheduleSave(fresh);
    return ok(fresh);
  }

  /** mock 模式下创建预填分类寄存器的全新工作区；非 mock 返回普通空工作区。 */
  createFreshWorkspace(): Workspace {
    return this.seedMockDefaultSheet(createEmptyWorkspace(undefined, environmentLanguage()));
  }

  /**
   * mock 模式下，仅当默认表仍是「未编辑的 defaultRowCount 个空行」时预填分类寄存器
   * （供 E2E/手动测试直接使用 Name/Comment 定位成功/失败场景）。
   * 已编辑、已删除行或非 mock 的工作区保持原样，不做覆盖。
   */
  private seedMockDefaultSheet(workspace: Workspace): Workspace {
    if (!this.isMockMode) return workspace;
    const sheet = workspace.sheets[0];
    if (sheet === undefined) return workspace;
    const expectedRowCount = defaultConfig.registerTable.defaultRowCount;
    if (sheet.rows.length !== expectedRowCount) return workspace;
    const pristine = sheet.rows.every(
      (row) => row.name === "" && row.comment === "" && row.addressDraft === "" && row.addressValue === null,
    );
    if (!pristine) return workspace;
    const seeded = createMockScenarioRows();
    return {
      ...workspace,
      sheets: workspace.sheets.map((s, index) =>
        index === 0
          ? {
              ...s,
              // 预填行（order 1..N）+ 保留的空白行（order N+1..defaultRowCount）。
              rows: [...seeded, ...s.rows.slice(seeded.length)],
              updatedAt: s.updatedAt,
            }
          : s,
      ),
    };
  }

  scheduleSave(workspace: Workspace): void {
    if (this.replacingWorkspace) return;
    this.autoSave.scheduleSave(workspace);
  }

  /** 立即保存当前待写快照（应用关闭/页面隐藏前调用）。 */
  async flush(): Promise<Result<void>> {
    return this.autoSave.flush();
  }

  /**
   * 应用进入/离开后台（移动端生命周期）：暂停/恢复轮询与追踪。
   * 配置（pollingTargets / activeTraces）保留在会话宿主内，回前台按原配置重启。
   */
  setBackgroundSuspended(suspended: boolean): void {
    if (suspended) {
      this.rtu.pauseBackground();
    } else {
      this.rtu.resumeBackground();
    }
  }

  /** 最近一次加载的恢复元数据（恢复提示）。 */
  getWorkspaceRecoveryInfo(): WorkspaceRecoveryInfo | null {
    return this.repository.getRecoveryInfo();
  }

  getSaveStatus(): SaveStatus {
    return this.autoSave.getStatus();
  }

  subscribeSaveStatus(listener: (status: SaveStatus) => void): () => void {
    this.saveListeners.add(listener);
    return () => this.saveListeners.delete(listener);
  }

  async copyTextToClipboard(text: string): Promise<Result<void>> {
    if (navigator.clipboard === undefined) {
      return fail(clipboardUnavailableError());
    }
    try {
      await navigator.clipboard.writeText(text);
      return ok(undefined);
    } catch {
      return fail(clipboardUnavailableError());
    }
  }

  async readTextFromClipboard(): Promise<Result<string | null>> {
    if (navigator.clipboard === undefined) {
      return fail(clipboardUnavailableError());
    }
    try {
      const text = await navigator.clipboard.readText();
      return ok(text === "" ? null : text);
    } catch {
      return fail(clipboardUnavailableError());
    }
  }

  // ---- 通信日志 CSV 导出（PRD §8.3 P1）：浏览器 Blob 下载 ----

  async saveTextFile(options: {
    suggestedName: string;
    content: string;
    encoding?: "utf8" | "base64";
    mimeType?: string;
  }): Promise<Result<SaveTextFileResponse>> {
    try {
      const blob = new Blob(
        [
          options.encoding === "base64"
            ? Uint8Array.from(atob(options.content), (char) => char.charCodeAt(0))
            : options.content,
        ],
        {
          type: options.mimeType ?? "text/csv;charset=utf-8",
        },
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = options.suggestedName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      return ok({ saved: true, filePath: null });
    } catch (cause) {
      return fail(
        createMamepError({
          code: "SAVE_TEXT_FILE_FAILED",
          category: "internal",
          userMessageKey: "panel.exportFailed",
          technicalMessage: cause instanceof Error ? cause.message : String(cause),
        }),
      );
    }
  }

  // ---- 工作区导入（PRD §8.3 P1）：浏览器走客户端文件选择（Upload），
  // 不走本端口；本方法按能力矩阵如实返回能力错误（UI 依 workspaceImport === "upload" 分支）。----

  openTextFile(_options?: { suggestedName?: string }): Promise<Result<OpenTextFileResponse>> {
    return Promise.resolve(
      fail(
        createMamepError({
          code: "OPEN_TEXT_FILE_UNSUPPORTED",
          category: "capability",
          userMessageKey: "errors.workspaceImportUnsupported",
          technicalMessage: "browser reads workspace files via client-side file picker",
        }),
      ),
    );
  }

  // ---- 插件运行时桥：浏览器无宿主桥，如实返回能力错误；
  // 契约与穷尽守卫先行，运行时语义补齐。----

  openBinaryFile(signal: AbortSignal, droppedFile?: File) {
    return openBrowserBinaryFile(signal, droppedFile);
  }

  pluginRuntimeLoad(_payload: PluginRuntimeLoadPayload): Promise<Result<null>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }

  pluginRuntimeUnload(_payload: PluginRuntimeUnloadPayload): Promise<Result<null>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }

  pluginRpc(_payload: PluginRpcPayload): Promise<Result<unknown>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }

  pluginContributionQuery(_payload?: { pointId?: string }): Promise<Result<PluginContributionQueryResponse>> {
    return Promise.resolve(fail(pluginRuntimeUnavailableError()));
  }
}
