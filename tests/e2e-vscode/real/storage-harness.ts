import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Frame,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isKnownVSCodeWebviewShellPageError } from "./known-upstream-errors";

export const ROOT = path.resolve(import.meta.dirname, "../../..");
export const EXTENSION_ID = "mamep2026.mamep2026";
const STORAGE_KEY = "mamep2026.plugins.v0";
export type Mode = "isolated" | "same-process";
export interface Plugin {
  manifest: {
    id: string;
    name: string;
    version: string;
    apiVersion: string;
    description: string;
    requiredCapabilities?: string[];
    executionRequirements?: { version: 0; requiredExecution: Mode };
    platform: { web: boolean; node: boolean };
    permissions: string[];
    contributes: Record<string, unknown>;
  };
  enabled: boolean;
  resources: [
    { path: string; type: string; encoding: string; content: string },
  ];
  integrity?: { algorithm: "SHA-256"; encoding: "utf-8"; digest: string };
  executionMode: Mode;
  approval?: { version: 0; contentDigest: string; permissions: string[] };
}
export interface Store {
  schemaVersion: 0;
  plugins: Plugin[];
}
export type Result<T> =
  { ok: true; value: T } | { ok: false; error: { code: string } };
export interface StorageBridge {
  workspaceLoad(): Promise<
    Result<{
      content: string;
      recoveryInfo: unknown;
    }>
  >;
  workspaceSave(content: string): Promise<Result<null>>;
  workspaceCreateBackup(): Promise<Result<null>>;
  hostPluginState(): Promise<
    Result<{
      revision: number;
      plugins: {
        pluginId: string;
        generation: number;
        stage: string;
        contributions: { protocolIds: string[] };
      }[];
    }>
  >;
  pluginStoreLoad(): Promise<Result<Store>>;
  pluginStoreSave(data: Store): Promise<Result<null>>;
  getDebugState(): Promise<Result<unknown>>;
  getColorTheme(): Promise<Result<"light" | "dark">>;
  sessionGetState(): Promise<Result<{ connectionState: string }>>;
}

/** Inspect the active host backend rather than the retired IndexedDB snapshot. */
export async function loadWorkspace(
  frame: Frame,
): Promise<Record<string, unknown>> {
  const result = await frame.evaluate(() =>
    (
      window as unknown as { mamepHost: StorageBridge }
    ).mamepHost.workspaceLoad(),
  );
  if (!result.ok)
    throw new Error(`Workspace load failed: ${result.error.code}`);
  return JSON.parse(result.value.content) as Record<string, unknown>;
}

/** Seed a workspace in the isolated test profile so its contents can be compared across restarts. */
export async function seedLegacyWorkspace(
  frame: Frame,
  workspace: Record<string, unknown>,
): Promise<void> {
  await frame.evaluate(
    (data) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("mamep2026", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("kv");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction("kv", "readwrite");
          transaction.objectStore("kv").put(data, "workspace");
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onabort = () => {
            database.close();
            reject(transaction.error);
          };
        };
      }),
    workspace,
  );
}

/** Exercise the real bridge from the trusted driver; plugins never receive this reference. */
export async function loadStore(frame: Frame): Promise<Store> {
  const result = await frame.evaluate(() =>
    (
      window as unknown as { mamepHost: StorageBridge }
    ).mamepHost.pluginStoreLoad(),
  );
  if (!result.ok) throw new Error(`Plugin load failed: ${result.error.code}`);
  return result.value;
}

export async function saveStore(frame: Frame, data: Store): Promise<void> {
  const result = await frame.evaluate(
    (next) =>
      (
        window as unknown as { mamepHost: StorageBridge }
      ).mamepHost.pluginStoreSave(next),
    data,
  );
  expect(result).toEqual({ ok: true, value: null });
}

/** Compare the UI-created approval against an independent SHA-256 calculation. */
export function expectApproval(plugin: Plugin): void {
  const content = {
    approvalVersion: 0,
    integrity: plugin.integrity,
    manifest: plugin.manifest,
    resources: plugin.resources,
    executionMode: plugin.executionMode,
  };
  const sortKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => [key, sortKeys(item)]),
      );
    }
    return value;
  };
  expect(plugin.approval).toEqual({
    version: 0,
    contentDigest: createHash("sha256")
      .update(JSON.stringify(sortKeys(content)))
      .digest("hex"),
    permissions: plugin.manifest.permissions,
  });
}

export async function uiFrame(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(
      async () => {
        for (const frame of page.frames()) {
          if (!frame.url().startsWith("vscode-webview://")) continue;
          if (
            await frame
              .locator("#root .ant-app")
              .count()
              .catch(() => 0)
          ) {
            found = frame;
            return true;
          }
        }
        return false;
      },
      { timeout: 45_000, message: "Production Webview did not become ready" },
    )
    .toBe(true);
  if (found === undefined) throw new Error("Production Webview missing");
  return found;
}

/** Install current production assets as a normal extension in an isolated user profile. */
export class VSCodeStorageRun {
  private app: ElectronApplication | undefined;
  private launchNumber = 0;
  readonly pids: number[] = [];
  readonly versions: string[] = [];
  readonly errors: string[] = [];
  readonly knownShellErrors: string[] = [];
  readonly directory: string;
  private readonly executable: string;
  private readonly info: TestInfo;
  constructor(directory: string, executable: string, info: TestInfo) {
    this.directory = directory;
    this.executable = executable;
    this.info = info;
  }

  async launch(): Promise<Frame> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (
        value !== undefined &&
        !/^(VSCODE_|MAMEP_)/i.test(key) &&
        key !== "ELECTRON_RUN_AS_NODE"
      )
        env[key] = value;
    }
    this.app = await _electron.launch({
      executablePath: this.executable,
      env,
      timeout: 60_000,
      args: [
        "--skip-welcome",
        "--skip-release-notes",
        "--disable-updates",
        "--new-window",
        "--locale=en",
        `--extensions-dir=${path.join(this.directory, "extensions")}`,
        `--user-data-dir=${path.join(this.directory, "user-data")}`,
      ],
    });
    const pid = this.app.process().pid;
    if (pid === undefined) throw new Error("VSCode process PID missing");
    expect(this.pids).not.toContain(pid);
    this.pids.push(pid);
    this.launchNumber += 1;
    await this.app
      .context()
      .tracing.start({ screenshots: true, snapshots: true, sources: true });
    const page = await this.app.firstWindow();
    this.versions.push(await page.evaluate(() => navigator.userAgent));
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        message.location().url.startsWith("vscode-webview://")
      )
        this.errors.push(message.text());
    });
    page.on("pageerror", (error) => {
      if (!(error.stack ?? "").includes("vscode-webview://")) return;
      if (isKnownVSCodeWebviewShellPageError(error))
        this.knownShellErrors.push(String(error));
      else this.errors.push(String(error));
    });
    await page.setViewportSize({ width: 1600, height: 1000 });
    const command = page.locator(".quick-input-widget input");
    await expect(page.locator(".monaco-workbench")).toBeVisible({
      timeout: 60_000,
    });
    const action = page
      .locator(".quick-input-list .monaco-list-row")
      .filter({ hasText: "打开主面板" })
      .first();
    // The palette snapshots available commands when it opens. Reopen it until
    // startup extension discovery has registered the production panel command.
    await expect(async () => {
      await page.keyboard.press("Escape");
      await page.keyboard.press("F1");
      await command.fill(">Mamep2026 打开主面板", { timeout: 2_000 });
      await expect(action).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await action.click();
    const frame = await uiFrame(page);
    await expect(
      frame.getByRole("button", { name: "Settings", exact: true }),
    ).toBeVisible();
    // The shell renders before plugin hydration finishes. Keep the fixture's
    // host theme equal to the initial workspace theme across every restart.
    await expect
      .poll(() =>
        frame.evaluate(
          () =>
            performance.getEntriesByName("mamep:startup:plugins-settled")
              .length,
        ),
      )
      .toBeGreaterThan(0);
    const theme = await frame.evaluate(() =>
      (
        window as unknown as { mamepHost: StorageBridge }
      ).mamepHost.getColorTheme(),
    );
    if (!theme.ok)
      throw new Error(`Host theme unavailable: ${theme.error.code}`);
    await expect
      .poll(() => loadWorkspace(frame))
      .toMatchObject({
        preferences: { theme: expect.stringMatching(/^(auto|light|dark)$/) },
      });
    // A production extension rejects the debug RPC. A development launch must fail this test.
    const debug = await frame.evaluate(() =>
      (
        window as unknown as { mamepHost: StorageBridge }
      ).mamepHost.getDebugState(),
    );
    expect(debug.ok).toBe(false);
    if (!debug.ok) expect(debug.error.code).toBe("DEBUG_PROBE_DISABLED");
    expect(
      await frame.evaluate(() =>
        (
          window as unknown as { mamepHost: StorageBridge }
        ).mamepHost.sessionGetState(),
      ),
    ).toEqual({ ok: true, value: { connectionState: "disconnected" } });
    const scripts = await frame
      .locator("script[src]")
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("src")),
      );
    expect(scripts.length).toBeGreaterThan(0);
    expect(
      scripts.every((src) => src !== null && src.includes("vscode-resource")),
    ).toBe(true);
    // Startup auto-opens Connection Settings once the shell is ready, which can
    // happen after plugins settle. Wait for it deterministically instead of
    // sampling visibility, then close it and let the close transition finish so
    // its mask cannot intercept the Settings click below.
    const connection = frame
      .locator(".ant-modal-container")
      .filter({ hasText: "Connection Settings" });
    await expect(connection).toBeVisible({ timeout: 15_000 });
    await connection.locator(".ant-modal-close").click();
    await expect(connection).toBeHidden();
    await frame.getByRole("button", { name: "Settings", exact: true }).click();
    await frame
      .locator(".settings-modal")
      .getByRole("tab", { name: "Plugins" })
      .click();
    await expect(frame.getByTestId("plugin-manager")).toBeVisible();
    return frame;
  }

  async close(): Promise<void> {
    const app = this.app;
    if (app === undefined) return;
    const child = app.process();
    try {
      const trace = this.info.outputPath(`restart-${this.launchNumber}.zip`);
      await app.context().tracing.stop({ path: trace });
      await this.info.attach(`restart-${this.launchNumber}`, {
        path: trace,
        contentType: "application/zip",
      });
    } finally {
      await app.close();
      this.app = undefined;
    }
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  }

  /** Read the real VSCode Memento database only after the process has exited. */
  diskStore(): Store {
    if (this.app !== undefined)
      throw new Error("Close VSCode before reading its database");
    const database = new DatabaseSync(
      path.join(this.directory, "user-data/User/globalStorage/state.vscdb"),
      { readOnly: true },
    );
    try {
      const row = database
        .prepare("SELECT value FROM ItemTable WHERE key = ?")
        .get(EXTENSION_ID);
      if (typeof row?.value !== "string")
        throw new Error("Extension globalState missing");
      const state = JSON.parse(row.value);
      expect(state).not.toHaveProperty(["mamep2026.plugins"]);
      const index = state[STORAGE_KEY] as {
        storageVersion: number;
        schemaVersion: 0;
        plugins: Array<Omit<Plugin, "resources"> & { entryFile?: string }>;
      };
      expect(index.storageVersion).toBe(0);
      expect(JSON.stringify(index)).not.toContain('"resources"');
      return {
        schemaVersion: index.schemaVersion,
        plugins: index.plugins.map(({ entryFile, ...metadata }) => {
          expect(entryFile).toMatch(/^[a-f0-9]{64}\.resources\.json$/);
          if (entryFile === undefined)
            throw new Error("Executable source reference missing");
          const entrySource = readFileSync(
            path.join(
              this.directory,
              "user-data/User/globalStorage",
              EXTENSION_ID,
              "plugin-sources-v0",
              entryFile,
            ),
            "utf8",
          );
          expect(
            `${createHash("sha256").update(entrySource).digest("hex")}.resources.json`,
          ).toBe(entryFile);
          return { ...metadata, resources: JSON.parse(entrySource) };
        }),
      };
    } finally {
      database.close();
    }
  }

  /** Seed the previous format only in this stopped, isolated test profile. */
  seedLegacyStore(data: Store): void {
    if (this.app !== undefined)
      throw new Error("Close VSCode before seeding legacy data");
    const database = new DatabaseSync(
      path.join(this.directory, "user-data/User/globalStorage/state.vscdb"),
    );
    try {
      const row = database
        .prepare("SELECT value FROM ItemTable WHERE key = ?")
        .get(EXTENSION_ID);
      if (typeof row?.value !== "string")
        throw new Error("Extension globalState missing");
      const state = JSON.parse(row.value);
      state["mamep2026.plugins"] = { ...data, schemaVersion: 7 };
      database
        .prepare("UPDATE ItemTable SET value = ? WHERE key = ?")
        .run(JSON.stringify(state), EXTENSION_ID);
    } finally {
      database.close();
    }
  }

  async dispose(): Promise<void> {
    const target = path.resolve(this.directory);
    if (
      path.dirname(target) !== path.resolve(tmpdir()) ||
      !path.basename(target).startsWith("mamep-vscode-storage-")
    )
      throw new Error("Unexpected cleanup directory");
    try {
      await this.close();
    } finally {
      try {
        await cp(
          path.join(this.directory, "user-data/logs"),
          this.info.outputPath("vscode-logs"),
          { recursive: true },
        );
        await this.info.attach("processes-and-errors", {
          body: JSON.stringify(
            {
              pids: this.pids,
              versions: this.versions,
              errors: this.errors,
              knownShellErrors: this.knownShellErrors,
            },
            null,
            2,
          ),
          contentType: "application/json",
        });
      } finally {
        // Only remove the directory allocated by mkdtemp; unlink the dependency junction first.
        await rm(
          path.join(target, "extensions", EXTENSION_ID, "node_modules"),
          {
            recursive: true,
            force: true,
          },
        );
        await rm(target, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        });
        await this.info.attach("cleanup", {
          body: "VSCode closed; isolated user data, extension staging and plugin markers removed.",
          contentType: "text/plain",
        });
      }
    }
  }
}

export const storageTest = test.extend<{ run: VSCodeStorageRun }>({
  // eslint-disable-next-line no-empty-pattern -- This fixture creates its own VSCode processes.
  run: async ({}, provide, info) => {
    const executable = process.env.MAMEP_VSCODE_EXECUTABLE;
    if (!executable) throw new Error("VSCode executable was not prepared");
    const directory = await mkdtemp(
      path.join(tmpdir(), "mamep-vscode-storage-"),
    );
    const run = new VSCodeStorageRun(directory, executable, info);
    try {
      const staged = path.join(directory, "extensions", EXTENSION_ID);
      await mkdir(staged, { recursive: true });
      const extension = JSON.parse(
        await readFile(
          path.join(ROOT, "apps/vscode-extension/package.json"),
          "utf8",
        ),
      );
      const root = JSON.parse(
        await readFile(path.join(ROOT, "package.json"), "utf8"),
      );
      await writeFile(
        path.join(staged, "package.json"),
        JSON.stringify({
          name: "mamep2026",
          publisher: extension.publisher,
          displayName: extension.displayName,
          version: root.version,
          engines: extension.engines,
          main: extension.main,
          activationEvents: extension.activationEvents,
          contributes: extension.contributes,
        }),
      );
      await cp(
        path.join(ROOT, "apps/vscode-extension/dist"),
        path.join(staged, "dist"),
        { recursive: true },
      );
      await symlink(
        path.join(ROOT, "apps/vscode-extension/node_modules"),
        path.join(staged, "node_modules"),
        "junction",
      );
      await mkdir(path.join(directory, "user-data/User"), { recursive: true });
      await writeFile(
        path.join(directory, "user-data/User/settings.json"),
        JSON.stringify({
          "workbench.startupEditor": "none",
          "workbench.colorTheme": "Light Modern",
          "extensions.autoUpdate": false,
          "telemetry.telemetryLevel": "off",
        }),
      );
      await provide(run);
      expect(run.errors).toEqual([]);
    } finally {
      await run.dispose();
    }
  },
});

export function pluginRow(frame: Frame, name: string) {
  return frame
    .getByTestId("plugin-manager")
    .locator(".ant-listy-item")
    .filter({ hasText: name });
}

/** Seed unapproved source, then use the real permission review and confirmation UI. */
export async function approve(
  frame: Frame,
  name: string,
  mode: Mode = "isolated",
): Promise<void> {
  const row = pluginRow(frame, name);
  await row.getByRole("button", { name: "Review permissions" }).click();
  const dialog = frame
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(dialog).toContainText(name);
  if (mode === "same-process")
    await expect(
      dialog.getByRole("button", {
        name: "Authorize same-process execution and install",
        exact: true,
      }),
    ).toBeVisible();
  await dialog
    .getByRole("button", {
      name:
        mode === "same-process"
          ? "Authorize same-process execution and install"
          : "Install",
      exact: true,
    })
    .click();
  await expect(dialog).toBeHidden();
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await expect
    .poll(
      async () =>
        (await loadStore(frame)).plugins.find(
          (entry) => entry.manifest.name === name,
        )?.approval,
    )
    .toBeDefined();
}

export function unapproved(id: string, name: string, source: string): Plugin {
  return {
    manifest: {
      id,
      name,
      version: "1.0.0",
      apiVersion: "0.0",
      description: "Storage access must fail with SecurityError",
      requiredCapabilities: [],
      platform: { web: true, node: false },
      permissions: [],
      contributes: {},
    },
    enabled: false,
    resources: [
      {
        path: "extension.js",
        type: "javascript",
        encoding: "utf-8",
        content: source,
      },
    ],
    executionMode: "isolated",
  };
}
