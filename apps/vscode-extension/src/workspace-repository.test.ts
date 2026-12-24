import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createEmptyWorkspace,
  createRegisterSheet,
  type Result,
} from "@mamep2026/domain";
import { serializeWorkspace } from "@mamep2026/workspace";
import type { KeyValueMemento } from "./plugin-store";
import {
  VscodeWorkspaceRepository,
  WORKSPACE_STATE_KEY,
} from "./workspace-repository";
import {
  decodeText,
  encodeText,
  workspaceFiles,
  type WorkspaceFiles,
} from "./workspace-files";

class State implements KeyValueMemento {
  readonly values = new Map<string, unknown>();
  get<T>(key: string): T | undefined {
    return structuredClone(this.values.get(key)) as T | undefined;
  }
  update = vi.fn(async (key: string, value: unknown) => {
    this.values.set(key, structuredClone(value));
  });
}

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.technicalMessage);
  return result.value;
}

function snapshot(name = "local workspace") {
  const workspace = createEmptyWorkspace();
  workspace.name = name;
  workspace.notes = "Shared notes";
  workspace.sheets = [createRegisterSheet("Measurements", 0)];
  workspace.activeSheetId = workspace.sheets[0]?.sheetId ?? null;
  workspace.panelLayout.sidebarWidth = 333;
  workspace.preferences.language = "zh-CN";
  return serializeWorkspace(workspace);
}

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function fixture(files: WorkspaceFiles = workspaceFiles) {
  const directory = await mkdtemp(join(tmpdir(), "mamep-workspace-"));
  directories.push(directory);
  const file = join(directory, "shared.json");
  const state = new State();
  const repository = new VscodeWorkspaceRepository(state, files);
  value(await repository.load());
  value(await repository.save(snapshot()));
  return { directory, file, state, repository };
}

it("persists the editor language on first load and keeps manual preferences", async () => {
  const state = new State();
  const repository = new VscodeWorkspaceRepository(
    state, undefined, undefined, undefined, undefined, "zh-CN",
  );
  const initial = value(await repository.load());
  expect(JSON.parse(initial.content)).toMatchObject({
    preferences: { language: "zh-CN", theme: "auto" },
  });
  const manual = createEmptyWorkspace();
  manual.preferences.theme = "dark";
  value(await repository.save(serializeWorkspace(manual)));
  expect(JSON.parse(value(await repository.load()).content)).toMatchObject({
    preferences: { language: "en-US", theme: "dark" },
  });
});

describe("VSCode workspace storage", () => {
  it("initializes absent host state and reuses it on restart", async () => {
    const state = new State();
    const initial = value(await new VscodeWorkspaceRepository(state).load());
    expect(JSON.parse(initial.content).schemaVersion).toBe(0);
    expect(value(await new VscodeWorkspaceRepository(state).load())).toEqual(
      initial,
    );
  });

  it.each(["0.20.0", "1.0.0"])(
    "handles historical host state at %s",
    async (version) => {
      for (const validBackup of [true, false]) {
        const state = new State();
        const source = JSON.stringify({
          schemaVersion: 11,
          notes: "historical",
        });
        const backup = validBackup ? snapshot("valid") : source;
        state.values.set(WORKSPACE_STATE_KEY, {
          storageVersion: 0,
          main: source,
          backup,
          file: null,
          local: null,
        });
        const repo = new VscodeWorkspaceRepository(
          state,
          undefined,
          undefined,
          undefined,
          version,
        );
        const loaded = value(await repo.load());
        expect(state.get(WORKSPACE_STATE_KEY)).toMatchObject({
          main: version === "1.0.0" ? source : null,
          backup: validBackup || version === "1.0.0" ? backup : null,
        });
        expect(loaded.recoveryInfo?.preview?.schemaVersion).toBe(
          validBackup ? 0 : undefined,
        );
        if (validBackup)
          expect(
            JSON.parse(value(await repo.recover("restore")).content).name,
          ).toBe("valid");
      }
    },
  );

  it("persists state, backup and reset across repository restarts", async () => {
    const { state, repository } = await fixture();
    value(await repository.save(snapshot("updated")));
    const saved = state.get<{ main: string; backup: string }>(
      WORKSPACE_STATE_KEY,
    );
    expect(JSON.parse(saved?.backup ?? "{}").name).toBe("local workspace");
    const restarted = new VscodeWorkspaceRepository(state);
    expect(JSON.parse(value(await restarted.load()).content).name).toBe(
      "updated",
    );
    value(await restarted.clear());
    expect(JSON.parse(value(await restarted.load()).content).name).not.toBe(
      "updated",
    );
    expect(state.get<{ backup: null }>(WORKSPACE_STATE_KEY)?.backup).toBeNull();
  });

  it.each(["0.20.0", "1.0.0"])("handles old data in a bound shared file at %s", async version => {
    const { repository, state, file } = await fixture();
    value(await repository.bind(file, true));
    const shared = JSON.parse(await readFile(file, "utf8"));
    shared.workspace.schemaVersion = 11;
    const old = JSON.stringify(shared);
    await writeFile(file, old);
    await writeFile(file + ".bak", old);
    const restarted = new VscodeWorkspaceRepository(state, undefined, undefined, undefined, version);
    const result = value(await restarted.load());
    if (version === "0.20.0") {
      expect(JSON.parse(await readFile(file, "utf8")).workspace.schemaVersion).toBe(0);
      await expect(readFile(file + ".bak")).rejects.toMatchObject({ code: "ENOENT" });
    } else {
      expect(result.recoveryInfo?.pending).toBe(true);
      expect(await readFile(file, "utf8")).toBe(old);
      expect(await readFile(file + ".bak", "utf8")).toBe(old);
      expect(JSON.parse(value(await restarted.recover("export")).content).data).toBe(encodeText(old));
    }
  });

  it("keeps layouts, connection profiles, preferences and plugin state out of shared files", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    const shared = JSON.parse(await readFile(file, "utf8"));
    expect(shared.storageVersion).toBe(0);
    expect(shared.workspace.notes).toBe("Shared notes");
    for (const key of [
      "panelLayout",
      "preferences",
      "connectionProfiles",
      "activeSheetId",
      "pluginStates",
      "pollingSettings",
    ])
      expect(shared.workspace).not.toHaveProperty(key);
    expect(shared.workspace.sheets[0]).not.toHaveProperty("columnWidths");
    const restored = JSON.parse(
      value(await new VscodeWorkspaceRepository(state).load()).content,
    );
    expect(restored.panelLayout.sidebarWidth).toBe(333);
    expect(restored.preferences.language).toBe("zh-CN");
    expect(restored.sheets[0].name).toBe("Measurements");
  });

  it("shares tables with another state store while keeping its local preferences", async () => {
    const { repository, file } = await fixture();
    value(await repository.bind(file, true));
    const otherState = new State();
    const other = new VscodeWorkspaceRepository(otherState);
    const otherWorkspace = JSON.parse(snapshot("other"));
    otherWorkspace.panelLayout.sidebarWidth = 555;
    otherWorkspace.preferences.language = "en-US";
    value(await other.load());
    value(await other.save(JSON.stringify(otherWorkspace)));
    value(await other.bind(file, false));
    const combined = JSON.parse(value(await other.load()).content);
    expect(combined.name).toBe("local workspace");
    expect(combined.panelLayout.sidebarWidth).toBe(555);
    expect(combined.preferences.language).toBe("en-US");
    expect(combined.activeSheetId).toBe(combined.sheets[0].sheetId);
    value(await other.detach());
    expect(await readFile(file, "utf8")).toContain("Shared notes");
    expect(JSON.parse(value(await other.load()).content).name).toBe(
      "local workspace",
    );
  });

  it("keeps shared bytes and backup unchanged for local-only edits even when timestamps advance", async () => {
    const { repository, file } = await fixture();
    value(await repository.bind(file, true));
    const before = await readFile(file, "utf8");
    const workspace = JSON.parse(value(await repository.load()).content);
    workspace.updatedAt += 100;
    workspace.sheets[0].updatedAt += 100;
    workspace.sheets[0].columnWidths = { name: 234 };
    workspace.preferences.language = "en-US";
    value(await repository.save(JSON.stringify(workspace)));
    expect(await readFile(file, "utf8")).toBe(before);
    await expect(readFile(`${file}.bak`)).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      JSON.parse(value(await repository.load()).content).sheets[0].columnWidths,
    ).toEqual({ name: 234 });
  });

  it("blocks subsequent writes after a backing read fails", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    const failingFiles = {
      read: vi.fn(async () => {
        throw new Error("Permission denied");
      }),
      commit: vi.fn(workspaceFiles.commit),
    };
    const restarted = new VscodeWorkspaceRepository(state, failingFiles);
    expect((await restarted.load()).ok).toBe(false);
    expect((await restarted.save(snapshot())).ok).toBe(false);
    expect(failingFiles.commit).not.toHaveBeenCalled();
  });

  it("rejects external edits, deletion and stale writers without overwriting the file", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    const stale = new VscodeWorkspaceRepository(state);
    value(await stale.load());
    value(await repository.save(snapshot("new saved content")));
    const expected = await readFile(file, "utf8");
    expect(await stale.save(snapshot("stale"))).toMatchObject({
      ok: false,
      error: { code: "PERSISTENCE_CONFLICT" },
    });
    expect(await readFile(file, "utf8")).toBe(expected);
    await writeFile(file, "external content");
    expect(await repository.save(snapshot())).toMatchObject({
      ok: false,
      error: { code: "PERSISTENCE_CONFLICT" },
    });
    expect(await readFile(file, "utf8")).toBe("external content");
    await rm(file);
    expect((await repository.save(snapshot())).ok).toBe(false);
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports a conflict once with instructions to preserve edits and reload", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    const notify = vi.fn();
    const reopened = new VscodeWorkspaceRepository(
      state,
      workspaceFiles,
      () => true,
      notify,
    );
    value(await reopened.load());
    await writeFile(file, "external edit");
    expect((await reopened.save(snapshot())).ok).toBe(false);
    expect((await reopened.save(snapshot())).ok).toBe(false);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining("Export edits from Settings"),
    );
  });

  it("serializes saves and rejects invalid input without changing either backend", async () => {
    const { repository, state } = await fixture();
    const before = state.get(WORKSPACE_STATE_KEY);
    expect((await repository.save("{broken")).ok).toBe(false);
    expect(state.get(WORKSPACE_STATE_KEY)).toEqual(before);
    const results = await Promise.all([
      repository.save(snapshot("first")),
      repository.save(snapshot("second")),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    const stored = state.get<{ main: string; backup: string }>(
      WORKSPACE_STATE_KEY,
    );
    expect(JSON.parse(stored?.main ?? "{}").name).toBe("second");
    expect(JSON.parse(stored?.backup ?? "{}").name).toBe("first");
  });

  it("archives corrupt legacy data and requires confirmation before restoring its backup", async () => {
    const state = new State();
    const repository = new VscodeWorkspaceRepository(state);
    state.values.set(WORKSPACE_STATE_KEY, {
      storageVersion: 0,
      main: "broken legacy",
      backup: snapshot("backup"),
      file: null,
      local: null,
    });
    const loaded = value(await repository.load());
    expect(loaded.recoveryInfo).toMatchObject({
      pending: true,
      preview: { name: "backup" },
    });
    expect((await repository.save(snapshot())).ok).toBe(false);
    expect((await repository.createBackup()).ok).toBe(false);
    const archive = JSON.parse(
      value(await repository.recover("export")).content,
    );
    expect(archive.data).toBe("broken legacy");
    expect(
      JSON.parse(value(await repository.recover("restore")).content).name,
    ).toBe("backup");
    value(await repository.clear());
    expect(
      [...state.values.keys()].some((key) =>
        key.startsWith("mamep2026.workspace.archive."),
      ),
    ).toBe(true);
  });

  it("preserves invalid UTF-8 bytes and restores a shared backup only after confirmation", async () => {
    const { repository, file } = await fixture();
    value(await repository.bind(file, true));
    value(await repository.createBackup());
    const expected = await readFile(file);
    await writeFile(file, Buffer.from([0xff, 0x80, 0x00]));
    const loaded = value(await repository.load());
    expect(loaded.recoveryInfo?.pending).toBe(true);
    const exported = JSON.parse(
      value(await repository.recover("export")).content,
    );
    expect(Buffer.from(exported.data, "base64")).toEqual(
      Buffer.from([0xff, 0x80, 0x00]),
    );
    expect((await repository.save(snapshot())).ok).toBe(false);
    value(await repository.recover("restore"));
    expect(await readFile(file)).toEqual(expected);
  });

  it("blocks recovery when the backup or archived original changes", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    value(await repository.createBackup());
    await writeFile(file, "bad");
    value(await repository.load());
    await writeFile(`${file}.bak`, "changed backup");
    expect((await repository.recover("restore")).ok).toBe(false);
    const info = value(await repository.load()).recoveryInfo;
    expect(info?.archiveId).toBeDefined();
    if (info?.archiveId) await state.update(info.archiveId, "changed archive");
    expect((await repository.clear()).ok).toBe(false);
    expect(await readFile(file, "utf8")).toBe("bad");
  });

  it("retains source data when archive preparation or state persistence fails", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    await writeFile(file, "bad");
    state.update.mockRejectedValueOnce(new Error("state unavailable"));
    expect(value(await repository.load()).recoveryInfo?.errorCode).toBe(
      "PERSISTENCE_RECOVERY_PREPARE_FAILED",
    );
    expect((await repository.clear()).ok).toBe(false);
    expect(
      JSON.parse(value(await repository.recover("export")).content).data,
    ).toBe(encodeText("bad"));
    expect(await readFile(file, "utf8")).toBe("bad");
  });

  it("preserves corrupt local state instead of silently replacing it with defaults", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    const stored = state.get<{ local: string }>(WORKSPACE_STATE_KEY);
    if (stored === undefined) throw new Error("Missing fixture state");
    const local = JSON.parse(stored.local);
    delete local.preferences;
    await state.update(WORKSPACE_STATE_KEY, {
      ...stored,
      local: JSON.stringify(local),
    });
    const loaded = value(await repository.load());
    expect(loaded.recoveryInfo?.pending).toBe(true);
    expect((await repository.save(snapshot())).ok).toBe(false);
    const archive = JSON.parse(
      value(await repository.recover("export")).content,
    );
    expect(archive.hostState.local).toBe(JSON.stringify(local));
    expect(JSON.parse(await readFile(file, "utf8")).workspace.name).toBe(
      "local workspace",
    );
  });

  it("reports a failed local save after a successful shared write and permits retry", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    state.update.mockRejectedValueOnce(new Error("state unavailable"));
    expect((await repository.save(snapshot("shared saved"))).ok).toBe(false);
    expect(JSON.parse(await readFile(file, "utf8")).workspace.name).toBe(
      "shared saved",
    );
    value(await repository.save(snapshot("retry")));
    expect(JSON.parse(value(await repository.load()).content).name).toBe(
      "retry",
    );
  });

  it("does not bind invalid files or overwrite an existing create target", async () => {
    const { repository, file, state } = await fixture();
    const before = state.get(WORKSPACE_STATE_KEY);
    await writeFile(file, "existing");
    expect((await repository.bind(file, true)).ok).toBe(false);
    expect((await repository.bind(file, false)).ok).toBe(false);
    expect(state.get(WORKSPACE_STATE_KEY)).toEqual(before);
    expect(await readFile(file, "utf8")).toBe("existing");
  });

  it("denies bound file access when workspace trust is absent", async () => {
    const { repository, file, state } = await fixture();
    value(await repository.bind(file, true));
    const files = {
      read: vi.fn(workspaceFiles.read),
      commit: vi.fn(workspaceFiles.commit),
    };
    const untrusted = new VscodeWorkspaceRepository(state, files, () => false);
    expect((await untrusted.load()).ok).toBe(false);
    expect((await untrusted.save(snapshot())).ok).toBe(false);
    expect(files.read).not.toHaveBeenCalled();
    expect(files.commit).not.toHaveBeenCalled();
  });

  it("keeps a valid empty shared file on reset and leaves no temporary files", async () => {
    const { repository, file, directory } = await fixture();
    value(await repository.bind(file, true));
    value(await repository.createBackup());
    value(await repository.clear());
    expect(JSON.parse(await readFile(file, "utf8")).storageVersion).toBe(0);
    expect(await readdir(directory)).toEqual(["shared.json"]);
    expect(value(await repository.load()).recoveryInfo).toBeNull();
  });

  it("detects a changed file during backup I/O and releases its lock", async () => {
    const { directory, file } = await fixture();
    await writeFile(file, "external");
    await expect(
      workspaceFiles.commit(file, encodeText("old"), encodeText("new")),
    ).rejects.toThrow("changed outside");
    expect(await readFile(file, "utf8")).toBe("external");
    expect(await readdir(directory)).toEqual(["shared.json"]);
  });

  it("does not remove an existing lock or damage the main file", async () => {
    const { file } = await fixture();
    await writeFile(file, "old");
    await writeFile(`${file}.mamep-lock`, "other writer");
    await expect(
      workspaceFiles.commit(file, encodeText("old"), encodeText("new")),
    ).rejects.toMatchObject({ code: "EEXIST" });
    expect(await readFile(file, "utf8")).toBe("old");
    expect(await readFile(`${file}.mamep-lock`, "utf8")).toBe("other writer");
    expect(decodeText(encodeText("unchanged"))).toBe("unchanged");
  });
});
