import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Frame,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { connectDesktopTcp } from "@mamep2026/e2e-fixtures/desktop-app";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { pathToFileURL } from "node:url";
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
import {
  executableFixture,
  probeManifest,
  probeSource,
} from "@mamep2026/e2e-fixtures/storage-probe";
import {
  applicationStorageContent,
  copyWorkspaceToBackup,
  readApplicationStorage,
} from "@mamep2026/e2e-fixtures/storage-helpers";
import { isKnownVSCodeWebviewShellPageError } from "./known-upstream-errors";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const EXTENSION_ID = "mamep2026.mamep2026";
const STORAGE_KEY = "mamep2026.plugins.v0";
type Mode = "isolated" | "same-process";
interface Plugin {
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
  entrySource: string;
  integrity?: { algorithm: "SHA-256"; encoding: "utf-8"; digest: string };
  executionMode: Mode;
  approval?: { version: 0; contentDigest: string; permissions: string[] };
}
interface Store {
  schemaVersion: 0;
  plugins: Plugin[];
}
type Result<T> =
  { ok: true; value: T } | { ok: false; error: { code: string } };
interface StorageBridge {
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
async function loadWorkspace(frame: Frame): Promise<Record<string, unknown>> {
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
async function seedLegacyWorkspace(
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
async function loadStore(frame: Frame): Promise<Store> {
  const result = await frame.evaluate(() =>
    (
      window as unknown as { mamepHost: StorageBridge }
    ).mamepHost.pluginStoreLoad(),
  );
  if (!result.ok) throw new Error(`Plugin load failed: ${result.error.code}`);
  return result.value;
}

async function saveStore(frame: Frame, data: Store): Promise<void> {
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
function expectApproval(plugin: Plugin): void {
  const content = {
    approvalVersion: 0,
    integrity: plugin.integrity,
    manifest: plugin.manifest,
    entrySource: plugin.entrySource,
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

async function uiFrame(page: Page): Promise<Frame> {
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
class VSCodeStorageRun {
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
    await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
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
    expect(theme.value).toBe("light");
    await expect
      .poll(() => loadWorkspace(frame))
      .toMatchObject({ preferences: { theme: theme.value } });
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
    const connection = frame
      .locator(".ant-modal-container")
      .filter({ hasText: "Connection Settings" });
    if (await connection.isVisible())
      await connection.locator(".ant-modal-close").click();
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
        plugins: Array<Omit<Plugin, "entrySource"> & { entryFile?: string }>;
      };
      expect(index.storageVersion).toBe(0);
      expect(JSON.stringify(index)).not.toContain('"entrySource"');
      return {
        schemaVersion: index.schemaVersion,
        plugins: index.plugins.map(({ entryFile, ...metadata }) => {
          expect(entryFile).toMatch(/^[a-f0-9]{64}\.mjs$/);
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
            `${createHash("sha256").update(entrySource).digest("hex")}.mjs`,
          ).toBe(entryFile);
          return { ...metadata, entrySource };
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

const storageTest = test.extend<{ run: VSCodeStorageRun }>({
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

function pluginRow(frame: Frame, name: string) {
  return frame
    .getByTestId("plugin-manager")
    .locator(".ant-listy-item")
    .filter({ hasText: name });
}

/** Seed unapproved source, then use the real permission review and confirmation UI. */
async function approve(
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

function unapproved(id: string, name: string, source: string): Plugin {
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
    entrySource: source,
    executionMode: "isolated",
  };
}

storageTest(
  "vendor host failure, retry and lifecycle reach the production Webview",
  async ({ run }, info) => {
    const id = "memobus-reg-non-contiguous-rw";
    const artifact = path.join(ROOT, "plugins", id, "release");
    const marker = path.join(run.directory, "vendor-ready");
    const record = unapproved(id, "Memobus Register Non-contiguous R/W", "");
    const distribution = JSON.parse(
      await readFile(path.join(artifact, `${id}.json`), "utf8"),
    );
    record.manifest = distribution.manifest;
    record.executionMode = "same-process";
    record.entrySource = distribution.entrySource;
    // Only the Extension Host fails. Preview and Webview activation still execute the vendor entry.
    record.entrySource += `\nif (globalThis.process?.versions?.node) {
    const fs = await import("node:fs");
    if (!fs.existsSync(${JSON.stringify(marker)})) throw new Error("Vendor dependency unavailable");
  }`;
    record.integrity = executableFixture(
      record.manifest,
      record.entrySource,
    ).integrity;
    let frame = await run.launch();
    await saveStore(frame, { schemaVersion: 0, plugins: [record] });
    await run.close();
    frame = await run.launch();
    await approve(frame, record.manifest.name, "same-process");
    const state = frame.getByTestId(`host-plugin-state-${id}`);
    const table = frame.getByRole("button", {
      name: "Memobus registers · Non-Contiguous R/W",
      exact: true,
    });
    const snapshot = () =>
      frame.evaluate(() =>
        (
          window as unknown as { mamepHost: StorageBridge }
        ).mamepHost.hostPluginState(),
      );
    await expect(state).toContainText("Host: failed");
    await expect(state).toContainText("Vendor dependency unavailable");
    await expect(table).toHaveCount(0);
    const failed = await snapshot();
    expect(failed).toMatchObject({
      ok: true,
      value: {
        plugins: [{ stage: "failed", contributions: { protocolIds: [] } }],
      },
    });
    const saved = await loadStore(frame);
    expectApproval(saved.plugins[0] ?? record);

    // Recover the fixture dependency without changing source or approval, then use the real retry button.
    await writeFile(marker, "ready");
    await pluginRow(frame, record.manifest.name)
      .getByRole("button", { name: "Reload on Host", exact: true })
      .click();
    await expect(state).toContainText("Host: active");
    await expect(state).not.toContainText("Vendor dependency unavailable");
    const recovered = await snapshot();
    expect(recovered).toMatchObject({
      ok: true,
      value: {
        plugins: [{ stage: "active", contributions: { protocolIds: [id] } }],
      },
    });
    expect(await loadStore(frame)).toEqual(saved);
    await frame.locator(".settings-modal .ant-modal-close").click();
    const mobileTables = frame.getByRole("button", { name: "Open table list" });
    if (await mobileTables.isVisible()) await mobileTables.click();
    await groupTablesByType(frame);
    await expect(table).toBeVisible();
    if (await mobileTables.isVisible()) await table.press("Escape");
    await frame.getByRole("button", { name: "Settings", exact: true }).click();
    await frame
      .locator(".settings-modal")
      .getByRole("tab", { name: "Plugins" })
      .click();
    const toggle = pluginRow(frame, record.manifest.name).getByRole("switch");
    await toggle.click();
    await expect(state).toContainText("Host: disabled");
    await expect(table).toHaveCount(0);
    await toggle.click();
    await expect(state).toContainText("Host: active");
    await run.close();
    expect(run.diskStore()).toEqual(saved);
    frame = await run.launch();
    await expect(frame.getByTestId(`host-plugin-state-${id}`)).toContainText(
      "Host: active",
    );
    await pluginRow(frame, record.manifest.name)
      .getByRole("button", { name: "Uninstall", exact: true })
      .click();
    const dialog = frame
      .locator(".ant-modal-container")
      .filter({ hasText: "Uninstall this plugin?" });
    await dialog
      .getByRole("button", { name: "Uninstall", exact: true })
      .click();
    await expect(pluginRow(frame, record.manifest.name)).toHaveCount(0);
    await expect
      .poll(snapshot)
      .toMatchObject({ ok: true, value: { plugins: [] } });
    await expect(
      frame.getByRole("button", {
        name: "Memobus registers · Non-Contiguous R/W",
        exact: true,
      }),
    ).toHaveCount(0);
    await info.attach("vendor-host-states", {
      body: JSON.stringify({ failed, recovered }, null, 2),
      contentType: "application/json",
    });
  },
);

storageTest(
  "TCP plugin codec and revocation cross the production Webview bridge",
  async ({ run }, info) => {
    // Reuse the same explicit TCP codec as the Electron production routing test.
    const entryPath = path.join(
      ROOT,
      "tests/e2e-electron/fixtures/tcp-plugin.mjs",
    );
    const entry: { manifest: Plugin["manifest"] } = await import(
      pathToFileURL(entryPath).href
    );
    const record = unapproved(
      entry.manifest.id,
      entry.manifest.name,
      await readFile(entryPath, "utf8"),
    );
    record.manifest = entry.manifest;
    record.integrity = executableFixture(
      record.manifest,
      record.entrySource,
    ).integrity;
    record.executionMode = "same-process";
    const received: number[][] = [];
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      let pending = Buffer.alloc(0);
      socket.on("data", (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 7) {
          const length = pending.readUInt16BE(4) + 6;
          if (pending.length < length) return;
          const request = pending.subarray(0, length);
          pending = pending.subarray(length);
          received.push([...request]);
          // One register with a fixed independent value; preserve the request transaction and unit.
          socket.write(
            Buffer.from([
              request[0] ?? 0,
              request[1] ?? 0,
              0,
              0,
              0,
              5,
              request[6] ?? 0,
              request[7] ?? 0,
              2,
              0x12,
              0x34,
            ]),
          );
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const endpoint = server.address();
    if (endpoint === null || typeof endpoint === "string")
      throw new Error("Missing TCP fixture endpoint");
    let frame: Frame | undefined;
    try {
      frame = await run.launch();
      await saveStore(frame, { schemaVersion: 0, plugins: [record] });
      await run.close();
      frame = await run.launch();
      const closeDrawer = (ui: Frame) => ui.locator(".settings-modal .ant-modal-close").click();
      const openPlugins = async (ui: Frame) => {
        await ui.getByRole("button", { name: "Settings", exact: true }).click();
        await ui.locator(".settings-modal").getByRole("tab", { name: "Plugins" }).click();
      };
      await closeDrawer(frame);
      await connectDesktopTcp(frame, endpoint.port);
      await openPlugins(frame);
      await approve(frame, record.manifest.name, "same-process");
      await expect(
        frame.getByTestId(`host-plugin-state-${record.manifest.id}`),
      ).toContainText("Host: active");
      await closeDrawer(frame);
      await groupTablesByType(frame);
      await frame.getByRole("button", { name: "TCP fixture", exact: true }).click();
      await openPlugins(frame);
      const read = (target: Frame) =>
        target.evaluate(async () => {
          const rows = [
            { key: "vendor-row", sheetId: "vendor-sheet", address: 10 },
          ];
          const route = {
            unitAddress: 1,
            protocol: "fixture-tcp",
            addressTransform: {
              transformId: "fixture.offset",
              enabled: true,
              parameters: { offset: 5 },
            },
          };
          const bridge = (
            window as unknown as {
              mamepHost: {
                onEvent(
                  listener: (event: { kind: string; payload: unknown }) => void,
                ): () => void;
                sessionBatchRead(
                  id: string,
                  requestRows: typeof rows,
                  requestRoute: typeof route,
                ): Promise<
                  Result<{
                    summary: { successCount: number; cancelledCount: number };
                  }>
                >;
              };
            }
          ).mamepHost;
          const events: unknown[] = [];
          const unsubscribe = bridge.onEvent((event) => {
            if (event.kind === "poll-result") events.push(event.payload);
          });
          try {
            const response = await bridge.sessionBatchRead(
              "vendor-tcp-read",
              rows,
              route,
            );
            return { response, events };
          } finally {
            unsubscribe();
          }
        });
      const result = await read(frame);
      expect(result).toMatchObject({
        response: { ok: true, value: { summary: { successCount: 1 } } },
      });
      expect(result.events).toContainEqual(
        expect.objectContaining({
          key: "vendor-row",
          address: 10,
          result: { ok: true, value: 0x1234 },
        }),
      );
      expect(received).toHaveLength(1);
      expect(received[0]?.slice(2)).toEqual([0, 0, 0, 6, 1, 65, 0, 15, 0, 1]);
      await pluginRow(frame, record.manifest.name).getByRole("switch").click();
      await expect(
        frame.getByTestId(`host-plugin-state-${record.manifest.id}`),
      ).toContainText("Host: disabled");
      const revoked = await read(frame);
      expect(revoked).toMatchObject({
        response: { ok: false, error: { code: "REQUEST_ROUTE_PROTOCOL_MISMATCH" } },
      });
      expect(received).toHaveLength(1);
      await pluginRow(frame, record.manifest.name).getByRole("button", { name: "Uninstall", exact: true }).click();
      await frame.getByRole("dialog", { name: "Uninstall this plugin?" }).getByRole("button", { name: "Uninstall", exact: true }).click();
      await expect(pluginRow(frame, record.manifest.name)).toHaveCount(0);
      await run.close();
      frame = await run.launch();
      await closeDrawer(frame);
      await connectDesktopTcp(frame, endpoint.port);
      await frame.getByRole("tab", { name: "HOLDING REGISTERS Sheet 1", exact: true }).click();
      const address = /^Address.*row 1,/;
      await frame.getByRole("button", { name: address }).click();
      const input = frame.getByRole("textbox", { name: address });
      await input.fill("1000");
      await input.press("Enter");
      await frame.getByRole("button", { name: /^Read row 1(,|$)/ }).click();
      await expect(frame.getByRole("button", { name: /^Data, row 1,/ })).toHaveText("1234");
      expect(received).toHaveLength(2);
      expect(received[1]?.slice(2)).toEqual([0, 0, 0, 6, 1, 3, 3, 232, 0, 1]);
      await info.attach("tcp-plugin-requests", {
        body: JSON.stringify({ received, result, revoked }, null, 2),
        contentType: "application/json",
      });
    } finally {
      try {
        if (frame !== undefined && !frame.isDetached())
          await frame.evaluate(() =>
            (
              window as unknown as {
                mamepHost: { sessionDisconnect(): Promise<Result<null>> };
              }
            ).mamepHost.sessionDisconnect(),
          );
      } finally {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    }
  },
);

storageTest(
  "production Webview read-only storage probe and disabled restart",
  async ({ run }, info) => {
    let frame = await run.launch();
    const probe = unapproved(probeManifest.id, probeManifest.name, probeSource);
    probe.manifest = probeManifest;
    probe.integrity = executableFixture(probeManifest, probeSource).integrity;
    await saveStore(frame, { schemaVersion: 0, plugins: [probe] });
    await run.close();
    frame = await run.launch();
    const hostBefore = applicationStorageContent({
      workspace: await loadWorkspace(frame),
    });
    await seedLegacyWorkspace(frame, await loadWorkspace(frame));
    const backupResult = await frame.evaluate(() =>
      (
        window as unknown as { mamepHost: StorageBridge }
      ).mamepHost.workspaceCreateBackup(),
    );
    expect(backupResult.ok).toBe(true);
    await copyWorkspaceToBackup(frame);
    const before = applicationStorageContent(
      await readApplicationStorage(frame),
    );
    expect(before["workspace-backup"]).toEqual(before.workspace);
    expect(before.plugins).toBeNull();
    await approve(frame, probe.manifest.name);
    await expect(
      frame.locator('iframe[title="Plugin runtime"]'),
    ).toHaveAttribute("sandbox", "allow-scripts");
    const installed = await loadStore(frame);
    const approved = installed.plugins.find(
      (entry) => entry.manifest.id === probe.manifest.id,
    );
    if (approved === undefined) throw new Error("Approved record missing");
    expectApproval(approved);
    expect(await loadStore(frame)).toEqual(installed);
    expect(
      applicationStorageContent({ workspace: await loadWorkspace(frame) }),
    ).toEqual(hostBefore);
    expect(
      applicationStorageContent(await readApplicationStorage(frame)),
    ).toEqual(before);
    await run.close();
    expect(run.diskStore()).toEqual(installed);
    frame = await run.launch();
    await expect(
      pluginRow(frame, probe.manifest.name).getByRole("switch"),
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      frame.locator('iframe[title="Plugin runtime"]'),
    ).toHaveAttribute("sandbox", "allow-scripts");
    expect(await loadStore(frame)).toEqual(installed);
    expect(
      applicationStorageContent({ workspace: await loadWorkspace(frame) }),
    ).toEqual(hostBefore);
    expect(
      applicationStorageContent(await readApplicationStorage(frame)),
    ).toEqual(before);
    await pluginRow(frame, probe.manifest.name).getByRole("switch").click();
    await expect(frame.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      0,
    );
    await expect
      .poll(
        async () =>
          (await loadStore(frame)).plugins.find(
            (entry) => entry.manifest.id === probe.manifest.id,
          )?.enabled,
      )
      .toBe(false);
    const disabled = await loadStore(frame);
    await run.close();
    expect(run.diskStore()).toEqual(disabled);
    frame = await run.launch();
    await expect(
      pluginRow(frame, probe.manifest.name).getByRole("switch"),
    ).toHaveAttribute("aria-checked", "false");
    await expect(frame.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      0,
    );
    expect(await loadStore(frame)).toEqual(disabled);
    await pluginRow(frame, probe.manifest.name).getByRole("switch").click();
    await expect(
      frame.locator('iframe[title="Plugin runtime"]'),
    ).toHaveAttribute("sandbox", "allow-scripts");
    await expect(
      pluginRow(frame, probe.manifest.name).getByRole("switch"),
    ).toHaveAttribute("aria-checked", "true");
    await info.attach("storage-snapshots", {
      body: JSON.stringify({ before, installed, disabled }, null, 2),
      contentType: "application/json",
    });
  },
);

storageTest(
  "workspace host state survives restart and ignores a retained legacy snapshot",
  async ({ run }, info) => {
    let frame = await run.launch();
    const workspace = await loadWorkspace(frame);
    workspace.notes = "Host storage restart regression";
    const saved = await frame.evaluate(
      (content) =>
        (
          window as unknown as { mamepHost: StorageBridge }
        ).mamepHost.workspaceSave(content),
      JSON.stringify(workspace),
    );
    expect(saved.ok).toBe(true);
    await seedLegacyWorkspace(frame, {
      ...workspace,
      notes: "Stale IndexedDB copy",
    });
    await run.close();
    frame = await run.launch();
    const restored = await loadWorkspace(frame);
    expect(restored.notes).toBe("Host storage restart regression");
    expect((await readApplicationStorage(frame)).workspace).toMatchObject({
      notes: "Stale IndexedDB copy",
    });
    expect(
      await frame.evaluate(() =>
        (
          window as unknown as { mamepHost: StorageBridge }
        ).mamepHost.sessionGetState(),
      ),
    ).toEqual({ ok: true, value: { connectionState: "disconnected" } });
    await info.attach("workspace-storage", {
      body: JSON.stringify(
        { restored, legacy: await readApplicationStorage(frame) },
        null,
        2,
      ),
      contentType: "application/json",
    });
  },
);

storageTest(
  "real globalState restart rejects changed consent before Webview and Node imports",
  async ({ run }, info) => {
    const cases = [
      "intact",
      "disabled",
      "source",
      "mode",
      "approval",
      "manifest",
    ] as const;
    const records = cases.map((change) => {
      const id = `consent-${change}`;
      const record = unapproved(id, `Consent ${change}`, "");
      record.manifest.platform.node = true;
      record.manifest.executionRequirements = {
        version: 0,
        requiredExecution: change === "mode" ? "isolated" : "same-process",
      };
      // Top-level markers detect imports even when activate later fails or is never called.
      record.entrySource = `
if (typeof document !== "undefined") document.documentElement.setAttribute("data-${id}", "imported");
if (typeof process !== "undefined" && process.versions?.node) {
  const fs = await import("node:fs"); fs.appendFileSync(${JSON.stringify(path.join(run.directory, `${id}.txt`))}, "imported\\n");
}
export const manifest = ${JSON.stringify(record.manifest)};
export function activate() {}
`;
      record.integrity = executableFixture(
        record.manifest,
        record.entrySource,
      ).integrity;
      return record;
    });
    let frame = await run.launch();
    await saveStore(frame, { schemaVersion: 0, plugins: records });
    await run.close();
    frame = await run.launch();
    for (const change of cases)
      await approve(
        frame,
        `Consent ${change}`,
        change === "mode" ? "isolated" : "same-process",
      );
    const approved = await loadStore(frame);
    for (const record of approved.plugins) expectApproval(record);
    for (const change of cases.filter((item) => item !== "mode")) {
      await expect(frame.locator("html")).toHaveAttribute(
        `data-consent-${change}`,
        "imported",
      );
      await expect
        .poll(() =>
          readFile(
            path.join(run.directory, `consent-${change}.txt`),
            "utf8",
          ).catch(() => ""),
        )
        .toContain("imported");
    }
    await run.close();
    expect(run.diskStore()).toEqual(approved);
    for (const change of cases)
      await rm(path.join(run.directory, `consent-${change}.txt`), {
        force: true,
      });
    frame = await run.launch();
    expect(await loadStore(frame)).toEqual(approved);
    for (const change of cases.filter((item) => item !== "mode")) {
      await expect(frame.locator("html")).toHaveAttribute(
        `data-consent-${change}`,
        "imported",
      );
      await expect
        .poll(() =>
          readFile(
            path.join(run.directory, `consent-${change}.txt`),
            "utf8",
          ).catch(() => ""),
        )
        .toContain("imported");
    }
    await pluginRow(frame, "Consent disabled").getByRole("switch").click();
    await expect
      .poll(
        async () =>
          (await loadStore(frame)).plugins.find(
            (entry) => entry.manifest.id === "consent-disabled",
          )?.enabled,
      )
      .toBe(false);
    const changed = await loadStore(frame);
    for (const record of changed.plugins) {
      if (record.manifest.id === "consent-source")
        record.entrySource += "\n// Changed source bytes.\n";
      if (record.manifest.id === "consent-mode")
        record.executionMode = "same-process";
      if (record.manifest.id === "consent-approval") delete record.approval;
      if (record.manifest.id === "consent-manifest")
        record.manifest.description += " Changed.";
    }
    // This is trusted-driver corruption, not a claim that an isolated plugin can reach globalState.
    await saveStore(frame, changed);
    await run.close();
    expect(run.diskStore()).toEqual(changed);
    for (const change of cases)
      await rm(path.join(run.directory, `consent-${change}.txt`), {
        force: true,
      });
    frame = await run.launch();
    await expect(frame.locator("html")).toHaveAttribute(
      "data-consent-intact",
      "imported",
    );
    await expect
      .poll(() =>
        readFile(path.join(run.directory, "consent-intact.txt"), "utf8").catch(
          () => "",
        ),
      )
      .toContain("imported");
    for (const change of cases.filter((item) => item !== "intact")) {
      const row = pluginRow(frame, `Consent ${change}`);
      await expect(row.getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "false",
      );
      if (change !== "disabled")
        await expect(
          row.getByRole("button", { name: "Review permissions" }),
        ).toBeVisible();
      await expect(frame.locator("html")).not.toHaveAttribute(
        `data-consent-${change}`,
        "imported",
      );
      await expect(
        readFile(path.join(run.directory, `consent-${change}.txt`), "utf8"),
      ).rejects.toMatchObject({ code: "ENOENT" });
    }
    await expect(frame.locator('iframe[title="Plugin runtime"]')).toHaveCount(
      0,
    );
    const restored = await loadStore(frame);
    for (const record of changed.plugins) {
      const actual = restored.plugins.find(
        (entry) => entry.manifest.id === record.manifest.id,
      );
      expect(actual?.entrySource).toBe(record.entrySource);
      expect(actual?.executionMode).toBe(record.executionMode);
    }
    await info.attach("consent-snapshots", {
      body: JSON.stringify({ approved, changed, restored }, null, 2),
      contentType: "application/json",
    });
  },
);

storageTest(
  "legacy plugins are discarded and cannot return after restart",
  async ({ run }, info) => {
    const source = `\uFEFF// ${"x".repeat(2 * 1024 * 1024)}\r\nexport function activate() {}\r\n`;
    const legacy: Store = {
      schemaVersion: 0,
      plugins: [unapproved("large-legacy", "Large legacy", source)],
    };
    let frame = await run.launch();
    await saveStore(frame, { schemaVersion: 0, plugins: [] });
    await run.close();
    run.seedLegacyStore(legacy);
    frame = await run.launch();
    expect(await loadStore(frame)).toEqual({ schemaVersion: 0, plugins: [] });
    await run.close();
    expect(run.diskStore()).toEqual({ schemaVersion: 0, plugins: [] });
    frame = await run.launch();
    expect(await loadStore(frame)).toEqual({ schemaVersion: 0, plugins: [] });
    await saveStore(frame, { schemaVersion: 0, plugins: [] });
    await run.close();
    expect(run.diskStore()).toEqual({ schemaVersion: 0, plugins: [] });
    await expect(
      readFile(
        path.join(
          run.directory,
          "user-data/User/globalStorage",
          EXTENSION_ID,
          "plugin-sources-v0",
          `${createHash("sha256").update(source).digest("hex")}.mjs`,
        ),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await info.attach("legacy-plugin-disposal", {
      body: JSON.stringify({
        sourceBytes: Buffer.byteLength(source),
        restarts: run.pids,
        removed: true,
      }),
      contentType: "application/json",
    });
  },
);
