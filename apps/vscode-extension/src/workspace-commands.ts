import type { Result } from "@mamep2026/domain";
import type { VscodeWorkspaceRepository } from "./workspace-repository";

export type WorkspaceStorageAction = "createShared" | "openShared" | "useState";

/** Native UI stays injectable; no renderer message can supply a file path. */
export interface WorkspaceCommandUi {
  panelOpen(): boolean;
  chooseFile(create: boolean): Promise<string | null>;
  confirm(message: string): Promise<boolean>;
  show(message: string): Promise<void>;
}

/** Switch storage only after the current panel is closed and queued writes have finished. */
export async function changeWorkspaceStorage(
  action: WorkspaceStorageAction,
  repository: VscodeWorkspaceRepository,
  ui: WorkspaceCommandUi,
): Promise<void> {
  if (ui.panelOpen()) {
    await ui.show(
      "Wait for the workspace to be saved, then close the Mamep2026 panel and run this command again.",
    );
    return;
  }
  const loaded = await repository.load();
  if (!loaded.ok) {
    await ui.show(loaded.error.technicalMessage);
    return;
  }
  if (loaded.value.migrationRequired) {
    await ui.show(
      "Open the Mamep2026 panel once to migrate its previous workspace, then close it and run this command again.",
    );
    return;
  }
  if (loaded.value.recoveryInfo?.pending) {
    await ui.show(
      "Open the Mamep2026 panel and resolve workspace recovery before switching storage.",
    );
    return;
  }
  const file =
    action === "useState"
      ? null
      : await ui.chooseFile(action === "createShared");
  if (action !== "useState" && file === null) return;
  const prompt =
    action === "openShared"
      ? `Use the tables and notes in ${file}? Local layout, connection profiles and preferences stay in VSCode.`
      : action === "createShared"
        ? `Save the current tables and notes in ${file} and use this file for future edits? Local settings stay in VSCode.`
        : "Copy the current workspace into VSCode storage? The shared file will be retained and will no longer receive edits from this window.";
  if (!(await ui.confirm(prompt))) return;
  // The user may reopen the panel while a native dialog is visible.
  if (ui.panelOpen()) {
    await ui.show("Close the Mamep2026 panel before switching storage.");
    return;
  }
  const result: Result<null> =
    file === null
      ? await repository.detach()
      : await repository.bind(file, action === "createShared");
  await ui.show(
    result.ok
      ? "Workspace storage updated. Open the Mamep2026 panel to continue offline."
      : result.error.technicalMessage,
  );
}
