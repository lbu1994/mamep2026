import {
  _electron,
  expect,
  type ElectronApplication,
  type Frame,
  type Locator,
  type Page,
} from "@playwright/test";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const require = createRequire(import.meta.url);

export async function openConnectionSettings(ui: Page | Frame) {
  const button = ui.getByRole("button", {
    name: /^(Connection Settings|连接设置)$/,
    exact: true,
  });
  if (!(await button.isVisible())) {
    await ui.getByRole("button", { name: /^(Open table list|Toggle sidebar)$/i }).click();
  }
  await button.click();
}

/**
 * Wait until the modal's enter transition finished. antd adds `ant-zoom-*` classes
 * while animating, and ConnectionSettingsModal resets the form in `afterOpenChange`
 * (animation end); interacting earlier lets that reset overwrite the chosen protocol.
 */
async function waitForDialogOpen(dialog: Locator) {
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveClass(/ant-zoom-(appear|enter)/);
}

/** Open a normal loopback connection through the desktop connection settings. */
export async function connectDesktopTcp(ui: Page | Frame, port: number) {
  const dialog = ui.getByRole("dialog", {
    name: /^(Connection Settings|连接设置)$/,
  });
  if (!(await dialog.isVisible()))
    await openConnectionSettings(ui);
  await waitForDialogOpen(dialog);
  await dialog.locator(".ant-segmented-item").filter({ hasText: "Modbus TCP" }).click();
  await dialog.getByPlaceholder("192.168.1.10").fill("127.0.0.1");
  await dialog
    .getByRole("spinbutton", { name: /^(TCP Port|TCP 端口)$/, exact: true })
    .fill(String(port));
  await dialog.getByRole("button", { name: /^(api )?(CONNECT|连接)$/i }).click();
  await expect(dialog).toBeHidden();
  await expect(ui.locator(".connection-cluster__button")).toHaveAttribute("data-conn-state", "connected");
}

/** Locate the production UI without depending on a particular plugin. */
export async function desktopUi(
  page: Page,
  platform: "electron" | "vscode",
): Promise<Page | Frame> {
  if (platform === "electron") return page;
  let result: Frame | undefined;
  await expect
    .poll(
      async () => {
        result = undefined;
        for (const frame of page.frames()) {
          if (
            frame.url().startsWith("vscode-webview://") &&
            (await frame
              .locator("#root .ant-app")
              .count()
              .catch(() => 0))
          ) {
            result = frame;
            break;
          }
        }
        return result !== undefined;
      },
      { timeout: 45000 },
    )
    .toBe(true);
  if (result === undefined)
    throw new Error("Production Webview is unavailable.");
  return result;
}

/** Isolated profiles keep test installation and workspaces away from user data. */
export async function createDesktopHarness(platform: "electron" | "vscode") {
  const directory = await mkdtemp(path.join(tmpdir(), "mamep-tool-e2e-"));
  let app: ElectronApplication | null = null;
  const staged = path.join(directory, "extensions/mamep2026.mamep2026");
  const cleanDirectory = async () => {
    const resolved = path.resolve(directory);
    if (
      path.dirname(resolved) !== path.resolve(tmpdir()) ||
      !path.basename(resolved).startsWith("mamep-tool-e2e-")
    )
      throw new Error("Unexpected cleanup directory.");
    try {
      await unlink(path.join(staged, "node_modules"));
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "ENOENT"
      )
        throw error;
    }
    await rm(resolved, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  };
  try {
    if (platform === "vscode") {
      const extension = JSON.parse(
        await readFile(
          path.join(root, "apps/vscode-extension/package.json"),
          "utf8",
        ),
      );
      const product = JSON.parse(
        await readFile(path.join(root, "package.json"), "utf8"),
      );
      await mkdir(staged, { recursive: true });
      await writeFile(
        path.join(staged, "package.json"),
        JSON.stringify({
          ...extension,
          name: "mamep2026",
          version: product.version,
        }),
      );
      await cp(
        path.join(root, "apps/vscode-extension/dist"),
        path.join(staged, "dist"),
        { recursive: true },
      );
      await symlink(
        path.join(root, "apps/vscode-extension/node_modules"),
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
    }
  } catch (error) {
    await cleanDirectory();
    throw error;
  }
  const close = async () => {
    const current = app;
    app = null;
    await current?.close();
  };
  return {
    directory,
    async launch() {
      await close();
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(process.env))
        if (
          value !== undefined &&
          key !== "ELECTRON_RUN_AS_NODE" &&
          !/^(VSCODE_|MAMEP_)/i.test(key)
        )
          env[key] = value;
      const executable =
        platform === "electron"
          ? String(require("electron"))
          : (process.env.MAMEP_VSCODE_EXECUTABLE ??
            "C:/Program Files/Microsoft VS Code/Code.exe");
      if (!existsSync(executable))
        throw new Error(
          "Desktop executable unavailable. Set MAMEP_VSCODE_EXECUTABLE for VSCode.",
        );
      if (platform === "electron") env.MAMEP_USER_DATA_DIR = directory;
      app = await _electron.launch({
        executablePath: executable,
        cwd: root,
        env,
        timeout: 60000,
        args:
          platform === "electron"
            ? ["dist-electron/main.js"]
            : [
                "--skip-welcome",
                "--skip-release-notes",
                "--disable-updates",
                "--new-window",
                "--locale=en",
                `--extensions-dir=${path.join(directory, "extensions")}`,
                `--user-data-dir=${path.join(directory, "user-data")}`,
              ],
      });
      const page = await app.firstWindow();
      await page.setViewportSize({ width: 1600, height: 1000 });
      if (platform === "vscode") {
        const command = page.locator(".quick-input-widget input");
        const action = page
          .locator(".quick-input-list .monaco-list-row")
          .filter({ hasText: "打开主面板" })
          .first();
        await expect(async () => {
          await page.keyboard.press("Escape");
          await page.keyboard.press("F1");
          await command.fill(">Mamep2026 打开主面板", { timeout: 2000 });
          await expect(action).toBeVisible({ timeout: 1000 });
        }).toPass({ timeout: 30000 });
        await action.click();
      }
      const ui = await desktopUi(page, platform);
      await expect(ui.locator(".register-table-tabs")).toBeVisible({
        timeout: 30000,
      });
      await expect.poll(() =>
        ui.evaluate(() => performance.getEntriesByName("mamep:startup:plugins-settled").length),
      ).toBeGreaterThan(0);
      const connection = ui
        .locator(".ant-modal-container")
        .filter({ hasText: /Connection Settings|连接设置/ });
      await expect(connection).toBeVisible({ timeout: 15000 });
      await connection.locator(".ant-modal-close").click();
      await expect(connection).toBeHidden();
      return { app, page, ui };
    },
    close,
    async dispose() {
      await close();
      await cleanDirectory();
    },
  };
}
