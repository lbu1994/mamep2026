import { describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, ok } from "@mamep2026/domain";
import { serializeWorkspace } from "@mamep2026/workspace";
import { changeWorkspaceStorage } from "./workspace-commands";
import { VscodeWorkspaceRepository } from "./workspace-repository";

async function fixture() {
  const values = new Map<string, unknown>();
  const repository = new VscodeWorkspaceRepository({
    get: <T>(key: string) => values.get(key) as T | undefined,
    update: async (key, value) => {
      values.set(key, value);
    },
  });
  await repository.load({
    main: serializeWorkspace(createEmptyWorkspace()),
    backup: null,
  });
  const bind = vi.spyOn(repository, "bind").mockResolvedValue(ok(null));
  const detach = vi.spyOn(repository, "detach").mockResolvedValue(ok(null));
  const ui = {
    panelOpen: vi.fn(() => false),
    chooseFile: vi.fn(async () => "chosen.json" as string | null),
    confirm: vi.fn(async () => true),
    show: vi.fn(async (_message: string) => {}),
  };
  return { repository, ui, bind, detach, values };
}

describe("workspace storage commands", () => {
  it("blocks switching while the panel is open", async () => {
    const { repository, ui, bind } = await fixture();
    ui.panelOpen.mockReturnValue(true);
    await changeWorkspaceStorage("createShared", repository, ui);
    expect(ui.chooseFile).not.toHaveBeenCalled();
    expect(bind).not.toHaveBeenCalled();
  });

  it.each(["picker", "confirmation"])(
    "keeps storage unchanged on %s cancellation",
    async (stage) => {
      const { repository, ui, bind, values } = await fixture();
      const before = structuredClone(values);
      if (stage === "picker") ui.chooseFile.mockResolvedValue(null);
      else ui.confirm.mockResolvedValue(false);
      await changeWorkspaceStorage("openShared", repository, ui);
      expect(bind).not.toHaveBeenCalled();
      expect(values).toEqual(before);
    },
  );

  it("checks again for a reopened panel after confirmation", async () => {
    const { repository, ui, bind } = await fixture();
    ui.confirm.mockImplementation(async () => {
      ui.panelOpen.mockReturnValue(true);
      return true;
    });
    await changeWorkspaceStorage("createShared", repository, ui);
    expect(bind).not.toHaveBeenCalled();
  });

  it("uses only the host-selected path after explicit confirmation", async () => {
    const { repository, ui, bind } = await fixture();
    await changeWorkspaceStorage("createShared", repository, ui);
    expect(bind).toHaveBeenCalledWith("chosen.json", true);
    expect(ui.confirm).toHaveBeenCalledOnce();
  });

  it("retains the shared file when switching back to state storage", async () => {
    const { repository, ui, detach } = await fixture();
    await changeWorkspaceStorage("useState", repository, ui);
    expect(ui.chooseFile).not.toHaveBeenCalled();
    expect(detach).toHaveBeenCalledOnce();
  });
});
