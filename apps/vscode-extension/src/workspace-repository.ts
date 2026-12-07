import {
  createEmptyWorkspace,
  createMamepError,
  discardLegacyStorage,
  isLegacyWorkspaceText,
  isLegacyWorkspace,
  fail,
  ok,
  type Result,
  type Workspace,
  type WorkspaceRecoveryInfo,
} from "@mamep2026/domain";
import {
  parseWorkspace,
  recoveryPreview,
  serializeWorkspace,
  type WorkspaceData,
} from "@mamep2026/workspace";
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

export const WORKSPACE_STATE_KEY = "mamep2026.workspace.v1";
const MAX_PENDING_OPERATIONS = 32;

interface StoredWorkspace {
  storageVersion: 0;
  main: string | null;
  backup: string | null;
  file: string | null;
  local: string | null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function legacySharedWorkspace(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const shared: unknown = JSON.parse(decodeText(raw));
    return (
      record(shared) &&
      shared.storageVersion === 0 &&
      isLegacyWorkspace(shared.workspace)
    );
  } catch {
    return false;
  }
}

function readState(value: unknown): StoredWorkspace {
  if (
    !record(value) ||
    value.storageVersion !== 0 ||
    !["main", "backup", "file", "local"].every(
      (key) => value[key] === null || typeof value[key] === "string",
    ) ||
    (value.file !== null && value.local === null)
  ) {
    throw new Error(
      "Invalid VSCode workspace state. The original state has been retained.",
    );
  }
  return {
    storageVersion: 0,
    main: value.main as string | null,
    backup: value.backup as string | null,
    file: value.file as string | null,
    local: value.local as string | null,
  };
}

function parse(text: string): Workspace {
  const result = parseWorkspace(JSON.parse(text));
  if (!result.ok) throw new Error(result.error.technicalMessage);
  return result.value;
}

function split(workspace: Workspace): { shared: string; local: string } {
  const data = JSON.parse(serializeWorkspace(workspace)) as WorkspaceData;
  const {
    activeSheetId,
    activeConnectionProfileId,
    connectionProfiles,
    pollingSettings,
    panelLayout,
    preferences,
    pluginStates,
    ...shared
  } = data;
  return {
    shared: JSON.stringify({
      storageVersion: 0,
      workspace: {
        ...shared,
        sheets: shared.sheets.map(
          ({ columnWidths: _widths, columnOrder: _order, ...sheet }) => sheet,
        ),
      },
    }),
    local: JSON.stringify({
      activeSheetId,
      activeConnectionProfileId,
      connectionProfiles,
      pollingSettings,
      panelLayout,
      preferences,
      pluginStates,
      sheetLayouts: data.sheets.map(
        ({ sheetId, columnWidths, columnOrder }) => ({
          sheetId,
          columnWidths,
          columnOrder,
        }),
      ),
    }),
  };
}

function join(sharedText: string, localText: string | null): Workspace {
  const shared: unknown = JSON.parse(sharedText);
  const local: unknown = localText === null ? {} : JSON.parse(localText);
  if (
    !record(shared) ||
    shared.storageVersion !== 0 ||
    !record(shared.workspace) ||
    !record(local)
  )
    throw new Error("Invalid shared workspace format");
  const defaults = JSON.parse(
    serializeWorkspace(createEmptyWorkspace()),
  ) as WorkspaceData;
  if (localText !== null && !Array.isArray(local.sheetLayouts))
    throw new Error("Invalid local sheet layouts");
  const layouts = Array.isArray(local.sheetLayouts) ? local.sheetLayouts : [];
  const sheets: unknown = shared.workspace.sheets;
  if (!Array.isArray(sheets))
    throw new Error("Invalid shared workspace sheets");
  // Only the explicit local fields can override shared data. Never load plugin grants from a file.
  const merged = {
    ...shared.workspace,
    activeSheetId: localText === null ? null : local.activeSheetId,
    activeConnectionProfileId:
      localText === null ? null : local.activeConnectionProfileId,
    connectionProfiles: localText === null ? [] : local.connectionProfiles,
    pollingSettings:
      localText === null ? defaults.pollingSettings : local.pollingSettings,
    panelLayout: localText === null ? defaults.panelLayout : local.panelLayout,
    preferences: localText === null ? defaults.preferences : local.preferences,
    pluginStates: localText === null ? [] : local.pluginStates,
    sheets: sheets.map((sheet: unknown) => {
      if (!record(sheet)) throw new Error("Invalid shared sheet");
      const layout: unknown = layouts.find(
        (entry: unknown) => record(entry) && entry.sheetId === sheet.sheetId,
      );
      return {
        ...sheet,
        columnWidths: record(layout) ? layout.columnWidths : {},
        columnOrder: record(layout) ? layout.columnOrder : null,
      };
    }),
  };
  const result = parseWorkspace(merged);
  if (!result.ok) throw new Error(result.error.technicalMessage);
  if (
    !result.value.sheets.some(
      (sheet) => sheet.sheetId === result.value.activeSheetId,
    )
  )
    result.value.activeSheetId =
      result.value.sheets.find((sheet) => sheet.open)?.sheetId ?? null;
  return result.value;
}

/** Local layout edits may advance timestamps without changing any shared content. */
function sharedContent(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  if (
    !record(parsed) ||
    !record(parsed.workspace) ||
    !Array.isArray(parsed.workspace.sheets)
  )
    return parsed;
  return {
    ...parsed,
    workspace: {
      ...parsed.workspace,
      updatedAt: 0,
      sheets: parsed.workspace.sheets.map((sheet: unknown) =>
        record(sheet) ? { ...sheet, updatedAt: 0 } : sheet,
      ),
    },
  };
}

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

  constructor(
    store: KeyValueMemento,
    files: WorkspaceFiles = workspaceFiles,
    trusted: () => boolean = () => true,
    reportError: (message: string) => void = () => {},
    version?: string,
  ) {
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
    if (
      JSON.stringify(this.store.get(WORKSPACE_STATE_KEY) ?? null) !==
      this.expectedState
    )
      throw new WorkspaceConflict();
    if (this.state.file !== null && !this.trusted())
      throw new Error(
        "Trust the VSCode workspace before accessing a shared file",
      );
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
            main: serializeWorkspace(createEmptyWorkspace()),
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
          const main =
            state.main !== null && isLegacyWorkspaceText(state.main)
              ? null
              : state.main;
          const backup =
            state.backup !== null && isLegacyWorkspaceText(state.backup)
              ? null
              : state.backup;
          if (main !== state.main || backup !== state.backup) {
            await this.publish({ ...state, main, backup });
            state = this.assertState();
          }
        }
        this.original =
          state.file === null ? state.main : await this.files.read(state.file);
        let backup =
          state.file === null
            ? state.backup
            : await this.files.read(`${state.file}.bak`);
        if (
          !this.discardLegacy &&
          backup !== null &&
          (state.file === null
            ? isLegacyWorkspaceText(backup)
            : legacySharedWorkspace(backup))
        ) {
          const source =
            state.file === null ? WORKSPACE_STATE_KEY : `${state.file}.bak`;
          const key = `mamep2026.workspace.archive.backup.${contentDigest(JSON.stringify([source, backup]))}`;
          const archive = JSON.stringify({
            version: 0,
            source,
            encoding: state.file === null ? "utf8" : "base64",
            data: backup,
          });
          if (this.store.get(key) === undefined)
            await this.store.update(key, archive);
          if (this.store.get(key) !== archive)
            throw new Error("Backup archive does not match the original");
        }
        if (this.discardLegacy && state.file !== null) {
          const discardMain = legacySharedWorkspace(this.original);
          const discardBackup = legacySharedWorkspace(backup);
          if (discardMain || discardBackup) {
            const empty = split(createEmptyWorkspace());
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
        try {
          if (this.original !== null)
            return this.response(this.decode(this.original, state));
          if (state.file === null && backup === null)
            return this.response(createEmptyWorkspace());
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
          if (typeof saved !== "string")
            throw new Error("Recovery archive is unavailable");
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
        return this.response(createEmptyWorkspace());
      } catch (cause) {
        this.initialized = false;
        throw cause;
      }
    });
  }

  private decode(raw: string, state: StoredWorkspace): Workspace {
    return state.file === null
      ? parse(raw)
      : join(decodeText(raw), state.local);
  }

  private async verifySource(): Promise<StoredWorkspace> {
    const state = this.assertState();
    const current =
      state.file === null ? state.main : await this.files.read(state.file);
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
      if (this.recovery?.pending)
        throw new Error("Confirm recovery or reset before saving");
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
          isDeepStrictEqual(
            sharedContent(decodeText(this.original)),
            sharedContent(parts.shared),
          )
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
      if (this.recovery?.pending)
        throw new Error("Confirm recovery before creating a backup");
      const state = await this.verifySource();
      if (this.original !== null) this.decode(this.original, state);
      if (state.file === null)
        await this.publish({ ...state, backup: state.main });
      else
        await this.files.commit(
          state.file,
          this.original,
          this.original,
          this.original,
        );
      return null;
    });
  }

  clear(): Promise<Result<null>> {
    return this.run(async () => {
      const state = this.recovery?.pending
        ? await this.verifyRecovery()
        : await this.verifySource();
      // A bound reset writes a valid empty shared document; it does not delete the user's file.
      const empty = createEmptyWorkspace();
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

  recover(
    action: "restore" | "export",
  ): Promise<Result<WorkspaceLoadResponse>> {
    return this.run(async () => {
      if (action === "export") {
        if (!this.recovery?.pending)
          throw new Error("No recovery source is available");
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
        state.file === null
          ? state.backup
          : await this.files.read(`${state.file}.bak`);
      if (backup !== candidate.raw) throw new WorkspaceConflict();
      if (state.file === null)
        await this.publish({ ...state, main: candidate.raw });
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
        throw new Error(
          "Trust the VSCode workspace before binding a shared file",
        );
      if (this.recovery?.pending)
        throw new Error("Resolve workspace recovery before switching storage");
      const state = await this.verifySource();
      const current =
        this.original === null
          ? createEmptyWorkspace()
          : this.decode(this.original, state);
      const parts = split(current);
      const target = await this.files.read(file);
      if (create) {
        if (target !== null)
          throw new Error(
            "The selected file already exists. Open it or choose a new file name.",
          );
        await this.files.commit(file, null, encodeText(parts.shared));
      } else {
        if (target === null)
          throw new Error("The selected shared workspace does not exist");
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
      if (this.original === null)
        throw new Error("The shared workspace is missing");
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
