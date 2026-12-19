import { describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, ok } from "@mamep2026/domain";
import { serializeWorkspace } from "@mamep2026/workspace";
import type { WorkspaceLoadResponse } from "@mamep2026/platform-api";
import { FileWorkspaceRepository } from "../../persistence/file-workspace-repository";

function fixture() {
  const content = serializeWorkspace(createEmptyWorkspace());
  const response: WorkspaceLoadResponse = {
    content,
    recoveryInfo: null,
  };
  const bridge = {
    workspaceLoad: vi.fn(async () => ok(response)),
    workspaceSave: vi.fn(async (_content: string) => ok(null)),
    workspaceClear: vi.fn(async () => ok(null)),
    workspaceCreateBackup: vi.fn(async () => ok(null)),
    workspaceRecovery: vi.fn(async (_action: "restore" | "export") =>
      ok(response),
    ),
  };
  return { bridge, repository: new FileWorkspaceRepository(bridge) };
}

describe("VSCode workspace bridge", () => {
  it("loads from the host on first use and restart", async () => {
    const { bridge, repository } = fixture();
    expect((await repository.load()).ok).toBe(true);
    expect((await new FileWorkspaceRepository(bridge).load()).ok).toBe(true);
    expect(bridge.workspaceLoad.mock.calls).toEqual([[], []]);
    expect(bridge.workspaceSave).not.toHaveBeenCalled();
  });
});
