import {
  createEmptyWorkspace,
  createMamepError,
  discardLegacyStorage,
  isLegacyWorkspaceText,
  fail,
  ok,
  type Result,
  type Workspace,
  type WorkspaceRecoveryInfo,
} from "@mamep2026/domain";
import { recoveryPreview, serializeWorkspace } from "@mamep2026/workspace";
import type { WorkspaceLoadResponse } from "@mamep2026/platform-api";
import { isDeepStrictEqual } from "node:util";
import type { KeyValueMemento } from "./plugin-store";
import {
  contentDigest,
  decodeText,
  encodeText,
  WorkspaceConflict,
  workspaceFiles,
  type WorkspaceFiles,
} from "./workspace-files";
import {
  WORKSPACE_STATE_KEY,
  MAX_PENDING_OPERATIONS,
  type StoredWorkspace,
  record,
  legacySharedWorkspace,
  readState,
  parse,
  split,
  join,
  sharedContent,
} from "./workspace-content";
export { WORKSPACE_STATE_KEY } from "./workspace-content";

/** Owns the active backend, revision checks and confirmed recovery. */
export class VscodeWorkspaceRepository {
  private queue: Promise<unknown> = Promise.resolve();
  private pendingCount = 0;
  private state: StoredWorkspace | null = null;
  private expectedState: string | null = null;
  private original: string | null = null;
  private recovery: WorkspaceRecoveryInfo | null = null;
  private archive: string | null = null;
  private candidate: { raw: string; workspace: Workspace } | null = null;
  private initialized = false;

  private readonly discardLegacy: boolean;
  private readonly store: KeyValueMemento;
  private readonly files: WorkspaceFiles;
  private readonly trusted: () => boolean;
  private readonly reportError: (message: string) => void;
  private reportedError: string | null = null;

  private readonly language: Workspace["preferences"]["language"];

  constructor(
    store: KeyValueMemento,
    files: WorkspaceFiles = workspaceFiles,
    trusted: () => boolean = () => true,
    reportError: (message: string) => void = () => {},
    version?: string,
    language: Workspace["preferences"]["language"] = "en-US",
  ) {
    this.language = language;
    this.discardLegacy = discardLegacyStorage(version);
    this.store = store;
    this.files = files;
    this.trusted = trusted;
    this.reportError = reportError;
  }

  private run<T>(operation: () => Promise<T>): Promise<Result<T>> {
    if (this.pendingCount >= MAX_PENDING_OPERATIONS)
      return Promise.resolve(
        this.error("PERSISTENCE_BUSY", "Too many pending workspace operations"),
      );
    this.pendingCount++;
    const task = this.queue.then(async () => {
      try {
        const result = await operation();
        this.reportedError = null;
        return ok(result);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        if (message !== this.reportedError) {
          this.reportedError = message;
          try {
            this.reportError(message);
          } catch {
            /* Notification failure must not discard the persistence error or block the queue. */
          }
        }
        return this.error(
          cause instanceof WorkspaceConflict
            ? "PERSISTENCE_CONFLICT"
            : this.recovery?.pending
              ? "PERSISTENCE_RECOVERY_PENDING"
              : "PERSISTENCE_FAILED",
          message,
        );
      } finally {
        this.pendingCount--;
      }
    });
    this.queue = task;
    return task;
  }

  private error(code: string, technicalMessage: string) {
    return fail(
      createMamepError({
        code,
        category: "persistence",
        userMessageKey: "errors.persistenceError",
        technicalMessage,
      }),
    );
  }

  private assertState(): StoredWorkspace {
    if (!this.initialized || this.state === null)
      throw new Error("Load the workspace before saving");
    if (JSON.stringify(this.store.get(WORKSPACE_STATE_KEY) ?? null) !== this.expectedState)
      throw new WorkspaceConflict();
    if (this.state.file !== null && !this.trusted())
      throw new Error("Trust the VSCode workspace before accessing a shared file");
    return this.state;
  }

  private async publish(state: StoredWorkspace): Promise<void> {
    await this.store.update(WORKSPACE_STATE_KEY, state);
    this.state = state;
    this.expectedState = JSON.stringify(state);
  }

  private response(workspace: Workspace): WorkspaceLoadResponse {
    return {
      content: serializeWorkspace(workspace),
      recoveryInfo: this.recovery,
    };
  }

  load(): Promise<Result<WorkspaceLoadResponse>> {
    return this.run(async () => {
      try {
        this.initialized = false;
        this.recovery = null;
        this.archive = null;
        this.candidate = null;
        const stored: unknown = this.store.get(WORKSPACE_STATE_KEY);
        if (stored === undefined) {
          await this.publish({
            storageVersion: 0,
            main: serializeWorkspace(createEmptyWorkspace(undefined, this.language)),
            backup: null,
            file: null,
            local: null,
          });
        } else {
          this.state = readState(stored);
          this.expectedState = JSON.stringify(stored);
        }
        this.initialized = true;
        let state = this.assertState();
        if (state.file === null && this.discardLegacy) {
          const main = state.main !== null && isLegacyWorkspaceText(state.main) ? null : state.main;
          const backup =
            state.backup !== null && isLegacyWorkspaceText(state.backup) ? null : state.backup;
          if (main !== state.main || backup !== state.backup) {
            await this.publish({ ...state, main, backup });
            state = this.assertState();
          }
        }
        this.original = state.file === null ? state.main : await this.files.read(state.file);
        let backup =
          state.file === null ? state.backup : await this.files.read(`${state.file}.bak`);
        if (
          !this.discardLegacy &&
          backup !== null &&
          (state.file === null ? isLegacyWorkspaceText(backup) : legacySharedWorkspace(backup))
        ) {
          const source = state.file === null ? WORKSPACE_STATE_KEY : `${state.file}.bak`;
          const key = `mamep2026.workspace.archive.backup.${contentDigest(JSON.stringify([source, backup]))}`;
          const archive = JSON.stringify({
            version: 0,
            source,
            encoding: state.file === null ? "utf8" : "base64",
            data: backup,
          });
          if (this.store.get(key) === undefined) await this.store.update(key, archive);
          if (this.store.get(key) !== archive)
            throw new Error("Backup archive does not match the original");
        }
        if (this.discardLegacy && state.file !== null) {
          const discardMain = legacySharedWorkspace(this.original);
          const discardBackup = legacySharedWorkspace(backup);
          if (discardMain || discardBackup) {
            const empty = split(createEmptyWorkspace(undefined, this.language));
            const replacement = discardMain
              ? backup === null || discardBackup
                ? encodeText(empty.shared)
                : null
              : this.original;
            await this.files.commit(
              state.file,
              this.original,
              replacement,
              discardBackup ? null : undefined,
              backup,
            );
            this.original = replacement;
            if (discardBackup) backup = null;
            if (discardMain) {
              await this.publish({ ...state, local: empty.local });
              state = this.assertState();
            }
          }
        }
        return this.loadOrPrepareRecovery(state, backup);
      } catch (cause) {
        this.initialized = false;
        throw cause;
      }
    });
  }

  private async loadOrPrepareRecovery(
    state: StoredWorkspace,
    backup: string | null,
  ): Promise<WorkspaceLoadResponse> {
    try {
      if (this.original !== null) return this.response(this.decode(this.original, state));
      if (state.file === null && backup === null) return this.response(createEmptyWorkspace(undefined, this.language));
    } catch {
      /* Preserve the source and expose a preview before any replacement. */
    }
    this.recovery = {
      recovered: true,
      source: "fresh",
      recoveredAt: Date.now(),
      backupTimestamp: null,
      errorCode: "PERSISTENCE_RECOVERY_PENDING",
      pending: true,
    };
    const archive = JSON.stringify({
      version: 0,
      source: state.file ?? WORKSPACE_STATE_KEY,
      encoding: state.file === null ? "utf8" : "base64",
      missing: this.original === null,
      data: this.original,
      hostState: state,
      capturedAt: this.recovery.recoveredAt,
    });
    const key = `mamep2026.workspace.archive.${contentDigest(JSON.stringify([state, this.original]))}`;
    try {
      const existing: unknown = this.store.get(key);
      if (existing === undefined) await this.store.update(key, archive);
      const saved: unknown = this.store.get(key);
      if (typeof saved !== "string") throw new Error("Recovery archive is unavailable");
      const verified: unknown = JSON.parse(saved);
      if (
        !record(verified) ||
        verified.data !== this.original ||
        !isDeepStrictEqual(verified.hostState, state) ||
        verified.source !== (state.file ?? WORKSPACE_STATE_KEY)
      )
        throw new Error("Recovery archive does not match the source");
      this.archive = saved;
      this.recovery.archiveId = key;
      if (backup !== null) {
        try {
          const workspace = this.decode(backup, state);
          this.candidate = { raw: backup, workspace };
          this.recovery.preview = recoveryPreview(workspace);
        } catch {
          /* An invalid backup must never become an executable recovery candidate. */
        }
      }
    } catch {
      this.recovery.errorCode = "PERSISTENCE_RECOVERY_PREPARE_FAILED";
    }
    return this.response(createEmptyWorkspace(undefined, this.language));
  }

  private decode(raw: string, state: StoredWorkspace): Workspace {
    return state.file === null ? parse(raw) : join(decodeText(raw), state.local, this.language);
  }

  private async verifySource(): Promise<StoredWorkspace> {
    const state = this.assertState();
    const current = state.file === null ? state.main : await this.files.read(state.file);
    if (current !== this.original) throw new WorkspaceConflict();
    return state;
  }

  private async verifyRecovery(): Promise<StoredWorkspace> {
    const state = await this.verifySource();
    if (
      !this.recovery?.pending ||
      !this.archive ||
      !this.recovery.archiveId ||
      this.store.get(this.recovery.archiveId) !== this.archive
    )
      throw new Error("Reload the recovery preview before continuing");
    return state;
  }

  save(content: string): Promise<Result<null>> {
    return this.run(async () => {
      if (this.recovery?.pending) throw new Error("Confirm recovery or reset before saving");
      const workspace = parse(content);
      const state = await this.verifySource();
      if (state.file === null) {
        const main = serializeWorkspace(workspace);
        await this.publish({ ...state, main, backup: state.main });
        this.original = main;
      } else {
        const parts = split(workspace);
        const main =
          this.original !== null &&
          isDeepStrictEqual(sharedContent(decodeText(this.original)), sharedContent(parts.shared))
            ? this.original
            : encodeText(parts.shared);
        await this.files.commit(
          state.file,
          this.original,
          main,
          main === this.original ? undefined : this.original,
        );
        this.original = main;
        // A local-state failure is reported even though the shared file has already been saved.
        try {
          await this.publish({ ...state, local: parts.local });
        } catch (cause) {
          throw new Error(
            `The shared file was saved, but local settings were not saved: ${cause instanceof Error ? cause.message : String(cause)}`,
            { cause },
          );
        }
      }
      return null;
    });
  }

  createBackup(): Promise<Result<null>> {
    return this.run(async () => {
      if (this.recovery?.pending) throw new Error("Confirm recovery before creating a backup");
      const state = await this.verifySource();
      if (this.original !== null) this.decode(this.original, state);
      if (state.file === null) await this.publish({ ...state, backup: state.main });
      else await this.files.commit(state.file, this.original, this.original, this.original);
      return null;
    });
  }

  clear(): Promise<Result<null>> {
    return this.run(async () => {
      const state = this.recovery?.pending
        ? await this.verifyRecovery()
        : await this.verifySource();
      // A bound reset writes a valid empty shared document; it does not delete the user's file.
      const empty = createEmptyWorkspace(undefined, this.language);
      const parts = split(empty);
      if (state.file !== null) {
        const main = encodeText(parts.shared);
        await this.files.commit(state.file, this.original, main, null);
        this.original = main;
      }
      await this.publish({
        ...state,
        main: state.file === null ? serializeWorkspace(empty) : null,
        backup: null,
        local: state.file === null ? null : parts.local,
      });
      if (state.file === null) this.original = this.state?.main ?? null;
      this.recovery = null;
      this.archive = null;
      this.candidate = null;
      return null;
    });
  }

  recover(action: "restore" | "export"): Promise<Result<WorkspaceLoadResponse>> {
    return this.run(async () => {
      if (action === "export") {
        if (!this.recovery?.pending) throw new Error("No recovery source is available");
        const state = this.assertState();
        return {
          content:
            this.archive ??
            JSON.stringify({
              version: 0,
              source: state.file ?? WORKSPACE_STATE_KEY,
              encoding: state.file === null ? "utf8" : "base64",
              missing: this.original === null,
              data: this.original,
              hostState: state,
            }),
          recoveryInfo: this.recovery,
        };
      }
      const state = await this.verifyRecovery();
      const candidate = this.candidate;
      if (candidate === null) throw new Error("No valid backup is available");
      const backup =
        state.file === null ? state.backup : await this.files.read(`${state.file}.bak`);
      if (backup !== candidate.raw) throw new WorkspaceConflict();
      if (state.file === null) await this.publish({ ...state, main: candidate.raw });
      else await this.files.commit(state.file, this.original, candidate.raw);
      this.original = candidate.raw;
      this.recovery = {
        recovered: true,
        source: "backup",
        recoveredAt: Date.now(),
        backupTimestamp: null,
        errorCode: null,
      };
      return this.response(candidate.workspace);
    });
  }

  /** Called only by native commands while no Webview is open. */
  bind(file: string, create: boolean): Promise<Result<null>> {
    return this.run(async () => {
      if (!this.trusted())
        throw new Error("Trust the VSCode workspace before binding a shared file");
      if (this.recovery?.pending)
        throw new Error("Resolve workspace recovery before switching storage");
      const state = await this.verifySource();
      const current =
        this.original === null ? createEmptyWorkspace(undefined, this.language) : this.decode(this.original, state);
      const parts = split(current);
      const target = await this.files.read(file);
      if (create) {
        if (target !== null)
          throw new Error("The selected file already exists. Open it or choose a new file name.");
        await this.files.commit(file, null, encodeText(parts.shared));
      } else {
        if (target === null) throw new Error("The selected shared workspace does not exist");
        join(decodeText(target), parts.local);
      }
      await this.publish({
        storageVersion: 0,
        main: null,
        backup: null,
        file,
        local: parts.local,
      });
      this.original = create ? encodeText(parts.shared) : target;
      return null;
    });
  }

  detach(): Promise<Result<null>> {
    return this.run(async () => {
      if (this.recovery?.pending)
        throw new Error("Resolve workspace recovery before switching storage");
      const state = await this.verifySource();
      if (state.file === null) return null;
      if (this.original === null) throw new Error("The shared workspace is missing");
      const main = serializeWorkspace(this.decode(this.original, state));
      await this.publish({
        storageVersion: 0,
        main,
        backup: null,
        file: null,
        local: null,
      });
      this.original = main;
      return null;
    });
  }
}
