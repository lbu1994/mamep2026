import { createMamepError, fail } from "@mamep2026/domain";
import {
  workspaceLoadResponseSchema,
  type VscodeHostApi,
} from "@mamep2026/platform-api";
import {
  createIdbKeyValueStore,
  type KeyValueStore,
} from "@mamep2026/platform-web";
import { FileWorkspaceRepository } from "./file-workspace-repository";

/** Read the legacy store once, only when the host explicitly requests migration. */
export class VscodeWorkspaceRepository extends FileWorkspaceRepository {
  constructor(
    bridge: Pick<
      VscodeHostApi,
      | "workspaceLoad"
      | "workspaceSave"
      | "workspaceClear"
      | "workspaceCreateBackup"
      | "workspaceRecovery"
    >,
    legacyStore: () => KeyValueStore = createIdbKeyValueStore,
  ) {
    const workspaceRecovery = bridge.workspaceRecovery?.bind(bridge);
    super({
      workspaceLoad: async () => {
        const loaded = await bridge.workspaceLoad();
        if (!loaded.ok) return loaded;
        const checked = workspaceLoadResponseSchema.safeParse(loaded.value);
        if (!checked.success || checked.data.migrationRequired !== true)
          return loaded;
        try {
          const store = legacyStore();
          const [main, backup] = await Promise.all([
            store.get("workspace"),
            store.get("workspace-backup"),
          ]);
          const migrated = await bridge.workspaceLoad({
            main: main === undefined ? null : JSON.stringify(main),
            backup: backup === undefined ? null : JSON.stringify(backup),
          });
          if (migrated.ok && migrated.value.migrationRequired === true)
            throw new Error("The host did not complete workspace migration");
          return migrated;
        } catch (cause) {
          return fail(
            createMamepError({
              code: "PERSISTENCE_MIGRATION_FAILED",
              category: "persistence",
              userMessageKey: "errors.persistenceError",
              technicalMessage:
                cause instanceof Error ? cause.message : String(cause),
            }),
          );
        }
      },
      workspaceSave: (content) => bridge.workspaceSave(content),
      workspaceClear: () => bridge.workspaceClear(),
      workspaceCreateBackup: () => bridge.workspaceCreateBackup(),
      ...(workspaceRecovery === undefined ? {} : { workspaceRecovery }),
    });
  }
}
