import { describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, ok } from "@mamep2026/domain";
import { serializeWorkspace } from "@mamep2026/workspace";
import type { WorkspaceLoadResponse } from "@mamep2026/platform-api";
import { VscodeWorkspaceRepository } from "./vscode-workspace-repository";

function fixture(migrationRequired = false) {
  const content = serializeWorkspace(createEmptyWorkspace());
  const response: WorkspaceLoadResponse = {
    content,
    recoveryInfo: null,
    migrationRequired,
  };
  const bridge = {
    workspaceLoad: vi.fn(
      async (_legacy?: { main: string | null; backup: string | null }) =>
        ok(response),
    ),
    workspaceSave: vi.fn(async (_content: string) => ok(null)),
    workspaceClear: vi.fn(async () => ok(null)),
    workspaceCreateBackup: vi.fn(async () => ok(null)),
    workspaceRecovery: vi.fn(async (_action: "restore" | "export") =>
      ok(response),
    ),
  };
  const store = {
    get: vi.fn(async (_key: string): Promise<unknown> => undefined),
    put: vi.fn(),
    delete: vi.fn(),
  };
  const open = vi.fn(() => store);
  return {
    bridge,
    store,
    open,
    response,
    repository: new VscodeWorkspaceRepository(bridge, open),
  };
}

describe("VSCode migration bridge", () => {
  it("never opens IndexedDB after the host target exists", async () => {
    const { repository, open, bridge } = fixture();
    expect((await repository.load()).ok).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(bridge.workspaceLoad).toHaveBeenCalledOnce();
  });

  it("copies both raw legacy records without writing or deleting either", async () => {
    const { repository, store, bridge, response } = fixture(true);
    const main = { broken: "preserve me" };
    const backup = JSON.parse(response.content);
    store.get.mockImplementation(async (key) =>
      key === "workspace" ? main : backup,
    );
    bridge.workspaceLoad
      .mockResolvedValueOnce(ok(response))
      .mockResolvedValueOnce(ok({ ...response, migrationRequired: false }));
    expect((await repository.load()).ok).toBe(true);
    expect(bridge.workspaceLoad).toHaveBeenNthCalledWith(2, {
      main: JSON.stringify(main),
      backup: JSON.stringify(backup),
    });
    expect(store.put).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("sends explicit missing records on first use", async () => {
    const { repository, bridge, response } = fixture(true);
    bridge.workspaceLoad
      .mockResolvedValueOnce(ok(response))
      .mockResolvedValueOnce(ok({ ...response, migrationRequired: false }));
    expect((await repository.load()).ok).toBe(true);
    expect(bridge.workspaceLoad).toHaveBeenNthCalledWith(2, {
      main: null,
      backup: null,
    });
  });

  it("fails migration when IndexedDB is unreadable without saving defaults", async () => {
    const { repository, open, bridge } = fixture(true);
    open.mockImplementation(() => {
      throw new Error("IndexedDB unavailable");
    });
    expect(await repository.load()).toMatchObject({
      ok: false,
      error: { code: "PERSISTENCE_MIGRATION_FAILED" },
    });
    expect(bridge.workspaceLoad).toHaveBeenCalledOnce();
    expect(bridge.workspaceSave).not.toHaveBeenCalled();
  });

  it("fails an incomplete migration instead of exposing an empty workspace", async () => {
    const { repository, bridge } = fixture(true);
    expect((await repository.load()).ok).toBe(false);
    expect(bridge.workspaceSave).not.toHaveBeenCalled();
  });
});
