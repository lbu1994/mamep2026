import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import { createHash } from "node:crypto";
/**
 * Electron 宿主侧插件执行面 e2e。
 *
 * 验证 Electron 端「插件一律手动安装 + 同进程执行」在**主进程**的真实闭环：
 * - 经 Settings → Plugins → Install Plugin 安装测试内生成的同进程可执行插件夹具
 *   （manifest 经主进程 open-text-file 读取；对话框由 electronApp.evaluate 桩替换）；
 * - 确认框中显式授权「同进程执行」（Same process）→ 渲染端 `plugin-store-save` → 主进程
 *   `plugins-v0.json` 原子落盘（断言文件内容含 executionMode/entrySource）；
 * - 主进程侧插件执行面随之同步（`onPluginStoreSaved` → HostPluginRuntime.sync）：插件被主进程加载
 *   并注册同步能力（变换/ codec 由 platform-node 单测覆盖加载与注册细节）；
 * - 关闭 → 同 userData 重启 → 插件仍在（渲染端从同一份 plugins-v0.json hydrate；主进程启动即 sync）；
 * - 卸载 → plugins-v0.json 清空（宿主执行面随之注销）；
 * - 全程无 console 错误。
 *
 * RTU sessions run in Renderer. The separate tcp-plugin-routing.spec.ts covers
 * Main-process TCP codecs and table transforms through the production bridge.
 */
import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expectNoConsoleErrors } from "../no-console-guard";
import { executableFixture, probeManifest, probeSource } from "@mamep2026/e2e-fixtures/storage-probe";
import { applicationStorageContent } from "@mamep2026/e2e-fixtures/storage-helpers";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

/** 宿主执行夹具：测试内生成，避免依赖具体插件的构建产物。 */
const PLUGIN_ID = "fixture-offset";
let pluginEntryPath = "";

function fixtureDistribution(): string {
  const manifest = {
    id: PLUGIN_ID,
    name: "Offset fixture",
    version: "1.0.0",
    apiVersion: "0.0",
    description: "Same-process address transform fixture.",
    platform: { web: true, node: true },
    permissions: [],
    requiredCapabilities: [],
    executionRequirements: {
      version: 0,
      requiredExecution: "same-process",
      reason: "Registers a synchronous address transform.",
    },
    translations: { "en-US": { offsetTitle: "Offset fixture" } },
    contributes: {
      addressTransform: {
        id: "fixture.offset",
        protocol: "rtu",
        titleKey: "offsetTitle",
        defaultConfig: { enabled: false },
      },
    },
  };
  const entrySource = `export const manifest = ${JSON.stringify(manifest)};
export function activate(ctx) {
  ctx.registries.addressTransform.register({
    id: "fixture.offset",
    protocol: "rtu",
    apply(value) { return { ok: true, value: value - 1 }; },
  });
}`;
  return JSON.stringify({
    format: "mamep-plugin",
    schemaVersion: 0,
    manifest,
    entrySource,
    integrity: {
      algorithm: "SHA-256",
      encoding: "utf-8",
      digest: createHash("sha256").update(entrySource).digest("hex"),
    },
  });
}

let userDataDir = "";
let app: ElectronApplication;
let page: Page;
const consoleErrors: string[] = [];

test("reports host-only activation failure and recovers through the production bridge", async () => {
  if (await page.locator(".settings-modal:visible").isVisible())
    await closeSettings();
  const entryPath = path.join(userDataDir, "host-result-fixture.json");
  const manifest = {
    id: "host-result-fixture",
    name: "Host result fixture",
    version: "1.0.0",
    apiVersion: "0.0",
    description: "Host result regression",
    platform: { web: true, node: true },
    permissions: [],
    contributes: {},
    executionRequirements: {
      version: 0,
      requiredExecution: "same-process",
      reason: "Host result regression",
    },
  };
  const entrySource = `export const manifest = ${JSON.stringify(manifest)};
export async function activate() {
  if (typeof process !== "undefined" && process.versions?.node && !globalThis.__hostResultRecovered) {
    throw new Error("Host result fixture unavailable");
  }
}
`;
  await writeFile(
    entryPath,
    JSON.stringify({
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest,
      entrySource,
      integrity: {
        algorithm: "SHA-256",
        encoding: "utf-8",
        digest: createHash("sha256").update(entrySource).digest("hex"),
      },
    }),
    "utf8",
  );
  await app.evaluate(async ({ dialog }, sourcePath) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [sourcePath],
    });
  }, entryPath);
  const section = await openPluginsSection();
  await section.getByRole("button", { name: "Install Plugin" }).click();
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await confirm
    .getByRole("button", {
      name: "Authorize same-process execution and install",
      exact: true,
    })
    .click();
  await expect(confirm).toBeHidden();
  const state = section.getByTestId("host-plugin-state-host-result-fixture");
  await expect(state).toContainText("Host: failed");
  await expect(state).toContainText("Host result fixture unavailable");
  const before = await readFile(
    path.join(userDataDir, "plugins-v0.json"),
    "utf8",
  );
  await app.evaluate(() => {
    Reflect.set(globalThis, "__hostResultRecovered", true);
  });
  await section
    .getByRole("button", { name: "Reload on Host", exact: true })
    .click();
  await expect(state).toContainText("Host: active");
  await expect(state).not.toContainText("Host result fixture unavailable");
  expect(
    await readFile(path.join(userDataDir, "plugins-v0.json"), "utf8"),
  ).toBe(before);
  const row = section
    .locator(".ant-listy-item")
    .filter({ hasText: "Host result fixture" });
  await row.getByRole("button", { name: "Uninstall", exact: true }).click();
  const uninstall = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await uninstall
    .getByRole("button", { name: "Uninstall", exact: true })
    .click();
  await expect(row).toHaveCount(0);
  await app.evaluate(async ({ dialog }, sourcePath) => {
    Reflect.deleteProperty(globalThis, "__hostResultRecovered");
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [sourcePath],
    });
  }, pluginEntryPath);
  await closeSettings();
});

let probePasses = 0;

async function launch(userDataDirPath: string): Promise<void> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== "ELECTRON_RUN_AS_NODE") env[key] = value;
  }
  env.MAMEP_USER_DATA_DIR = userDataDirPath;
  app = await _electron.launch({
    executablePath: require("electron"),
    args: ["dist-electron/main.js"],
    cwd: REPO_ROOT,
    env,
  });
  page = await app.firstWindow();
  page.on("console", (msg) => {
    if (msg.text() === "Read-only storage probe passed") probePasses++;
    if (msg.type() === "error") consoleErrors.push(`${test.info().title}: ${msg.text()} (${JSON.stringify(msg.location())})`);
  });
  page.on("pageerror", (err) => consoleErrors.push(err.stack || err.message));
  // 关闭启动弹出的 Connection Settings（本 spec 不连接设备），避免遮罩拦截点击。
  await page.waitForSelector(".ant-modal-container:visible", {
    timeout: 15000,
  });
  await page.waitForTimeout(1000);
  await page
    .locator(".ant-modal-container:visible .ant-modal-close")
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".ant-modal-container:visible")).toHaveCount(0);
}

test.beforeAll(async () => {
  userDataDir = await mkdtemp(path.join(tmpdir(), "mamep-plugin-host-"));
  pluginEntryPath = path.join(userDataDir, "offset-fixture.json");
  await writeFile(pluginEntryPath, fixtureDistribution(), "utf8");
  // 系统对话框不可自动化：主进程 dialog.showOpenDialog 桩 → 插件夹具路径。
  await launch(userDataDir);
  await app.evaluate(async ({ dialog }, entryPath) => {
    (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog =
      async () => ({ canceled: false, filePaths: [entryPath] });
  }, pluginEntryPath);
});

test.afterAll(async () => {
  try {
    await app.close();
  } catch {
    // 已关闭。
  }
  await rm(userDataDir, { recursive: true, force: true });
  expectNoConsoleErrors(consoleErrors);
});

/** 打开 设置模态框的 Plugins 页签。 */
async function openPluginsSection() {
  await page
    .getByRole("button", { name: "Settings", exact: true })
    .evaluate((el) => (el as HTMLElement).click());
  await page.waitForSelector(".settings-modal:visible", {
    timeout: 5000,
  });
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: "Plugins" })
    .click();
  const section = page.getByTestId("plugin-manager");
  await expect(section).toBeVisible();
  return section;
}

async function closeSettings(): Promise<void> {
  await page
    .locator(".settings-modal .ant-modal-close")
    .first()
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page.locator(".settings-modal"),
  ).toBeHidden();
}

test("vendor RTU contributions and host state follow enable, disable and uninstall", async () => {
  const id = "memobus-reg-non-contiguous-rw";
  if (await page.locator(".settings-modal:visible").isVisible())
    await closeSettings();
  await app.evaluate(
    ({ dialog }, sourcePath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [sourcePath],
      });
    },
    path.join(REPO_ROOT, "plugins", id, "release", `${id}.json`),
  );
  try {
    const manager = await openPluginsSection();
    await manager.getByRole("button", { name: "Install Plugin" }).click();
    const confirm = page
      .locator(".ant-modal-container")
      .filter({ hasText: "Install this plugin?" });
    await confirm
      .getByRole("button", {
        name: "Authorize same-process execution and install",
        exact: true,
      })
      .click();
    await expect(confirm).toBeHidden();
    const state = manager.getByTestId(`host-plugin-state-${id}`);
    const row = manager
      .locator(".ant-listy-item")
      .filter({ hasText: "Memobus Register Non-contiguous R/W" });
    await expect(state).toContainText("Host: active");
    await closeSettings();
    await groupTablesByType(page);
    const table = page.getByRole("button", {
      name: "Memobus registers · Non-Contiguous R/W",
      exact: true,
    });
    await expect(table).toBeVisible();
    await openPluginsSection();
    await row.getByRole("switch").click();
    await expect(state).toContainText("Host: disabled");
    await expect(table).toHaveCount(0);
    await row.getByRole("switch").click();
    await expect(state).toContainText("Host: active");
    await closeSettings();
    await expect(table).toBeVisible();
    await openPluginsSection();
    await row.getByRole("button", { name: "Uninstall", exact: true }).click();
    const uninstall = page
      .locator(".ant-modal-container")
      .filter({ hasText: "Uninstall this plugin?" });
    await uninstall
      .getByRole("button", { name: "Uninstall", exact: true })
      .click();
    await expect(row).toHaveCount(0);
    await expect(table).toHaveCount(0);
    await closeSettings();
    await expect(page.locator(".ant-layout-header")).toContainText("Offline");
  } finally {
    await app.evaluate(({ dialog }, sourcePath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [sourcePath],
      });
    }, pluginEntryPath);
  }
});

test("安装同进程可执行插件 → 主进程 plugins-v0.json 落盘（含 executionMode/entrySource）", async () => {
  const section = await openPluginsSection();
  await section.getByRole("button", { name: "Install Plugin" }).click();

  // manifest 经主进程 open-text-file（对话框已桩替换为插件产物路径）。
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(confirm).toBeVisible({ timeout: 10000 });
  // 执行模式：显式授权「同进程执行」（隔离线程无法贡献同步能力）。
  await expect(
    confirm.getByRole("button", {
      name: "Authorize same-process execution and install",
      exact: true,
    }),
  ).toBeVisible();
  await confirm
    .getByRole("button", {
      name: "Authorize same-process execution and install",
      exact: true,
    })
    .click();
  await expect(confirm).toBeHidden({ timeout: 10000 });
  await expect(section).toContainText("Offset fixture", { timeout: 10000 });
  await closeSettings();

  // 主进程 plugins-v0.json 原子落盘：插件记录含 entrySource + executionMode。
  await expect
    .poll(
      async () => {
        try {
          return await readFile(
            path.join(userDataDir, "plugins-v0.json"),
            "utf8",
          );
        } catch {
          return "";
        }
      },
      { timeout: 10000 },
    )
    .toContain(PLUGIN_ID);
  const stored = JSON.parse(
    await readFile(path.join(userDataDir, "plugins-v0.json"), "utf8"),
  ) as {
    schemaVersion: number;
    plugins: Array<{
      enabled: boolean;
      executionMode?: string;
      entrySource?: string;
    }>;
  };
  expect(stored.schemaVersion).toBe(0);
  expect(stored.plugins).toHaveLength(1);
  expect(stored.plugins[0]?.executionMode).toBe("same-process");
  expect(stored.plugins[0]?.enabled).toBe(true);
  expect(stored.plugins[0]?.entrySource ?? "").toContain("activate");
});

test("重启（同 userData）→ 插件仍在（主进程按 plugins-v0.json 重建宿主执行面）", async () => {
  await app.close();
  await launch(userDataDir);
  const section = await openPluginsSection();
  await expect(section).toContainText("Offset fixture", { timeout: 10000 });
  await closeSettings();
});

test("卸载 → plugins-v0.json 清空（宿主侧插件随之注销）", async () => {
  const section = await openPluginsSection();
  // 每行卸载按钮（i18n：Uninstall）。
  await section
    .getByRole("button", { name: "Uninstall" })
    .first()
    .evaluate((el) => (el as HTMLElement).click());
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(section).not.toContainText("Offset fixture", { timeout: 10000 });
  await closeSettings();

  await expect
    .poll(
      async () => {
        try {
          const data = JSON.parse(
            await readFile(path.join(userDataDir, "plugins-v0.json"), "utf8"),
          ) as { plugins: unknown[] };
          return data.plugins.length;
        } catch {
          return -1;
        }
      },
      { timeout: 10000 },
    )
    .toBe(0);
});

test("isolated plugin cannot access storage or the preload bridge; file tampering cannot authorize restart", async () => {
  const entryPath = path.join(userDataDir, "storage-isolation.json");
  await writeFile(entryPath, JSON.stringify(executableFixture(probeManifest, probeSource)), "utf8");
  await app.evaluate(async ({ dialog }, selectedPath) => {
    (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog =
      async () => ({ canceled: false, filePaths: [selectedPath] });
  }, entryPath);
  const workspacePath = path.join(userDataDir, "workspace.json");
  await expect
    .poll(async () => readFile(workspacePath, "utf8").catch(() => ""))
    .not.toBe("");
  const workspace = await readFile(workspacePath, "utf8");
  const backupPath = path.join(userDataDir, "workspace.json.bak");
  await writeFile(backupPath, workspace, "utf8");

  const section = await openPluginsSection();
  await section.getByRole("button", { name: "Install Plugin" }).click();
  const dialog = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(dialog).toContainText("Storage isolation regression");
  await dialog
    .getByRole("button", {
      name: "Install",
      exact: true,
    })
    .click();
  await expect(dialog).toBeHidden();
  const row = section
    .locator(".ant-listy-item")
    .filter({ hasText: "Storage isolation regression" });
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveAttribute(
    "sandbox",
    "allow-scripts",
  );
  const pluginsPath = path.join(userDataDir, "plugins-v0.json");
  await expect
    .poll(async () => readFile(pluginsPath, "utf8"))
    .toContain("storage-isolation-regression");
  const installed = await readFile(pluginsPath, "utf8");
  await expect.poll(() => probePasses).toBe(1);
  await app.close();
  await launch(userDataDir);
  const reopened = await openPluginsSection();
  await expect(
    reopened
      .locator(".ant-listy-item")
      .filter({ hasText: "Storage isolation regression" })
      .getByRole("switch"),
  ).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => probePasses).toBe(2);
  expect(await readFile(pluginsPath, "utf8")).toBe(installed);
  expect(
    applicationStorageContent({
      workspace: JSON.parse(await readFile(workspacePath, "utf8")),
      "workspace-backup": JSON.parse(await readFile(backupPath, "utf8")),
    }),
  ).toEqual(
    applicationStorageContent({
      workspace: JSON.parse(workspace),
      "workspace-backup": JSON.parse(workspace),
    }),
  );

  await app.close();
  const tampered = JSON.parse(installed) as {
    plugins: Array<{ executionMode: string; entrySource: string }>;
  };
  const record = tampered.plugins[0];
  if (record === undefined) throw new Error("Installed plugin missing");
  record.executionMode = "same-process";
  record.entrySource =
    'document.documentElement.dataset.unapprovedPlugin = "executed";\n' +
    record.entrySource;
  await writeFile(pluginsPath, JSON.stringify(tampered), "utf8");
  await launch(userDataDir);
  const restoredSection = await openPluginsSection();
  const restoredRow = restoredSection
    .locator(".ant-listy-item")
    .filter({ hasText: "Storage isolation regression" });
  await expect(restoredRow.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(
    restoredRow.getByRole("button", { name: "Review permissions" }),
  ).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-unapproved-plugin",
    "executed",
  );
  await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
});
