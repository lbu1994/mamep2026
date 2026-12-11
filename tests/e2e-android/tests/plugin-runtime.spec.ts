/**
 * Android 插件安装与可执行插件 E2E。
 *
 * 本待办的核心问题是「Android WebView 能否**执行**可执行插件（Blob Worker +
 * Worker 内 blob entry 动态 import）」。生产 APK（`https://localhost`，构建期 CSP 已注入）
 * 下逐层验证：
 *
 * 1. **探针证据**：页面上下文直接跑一次「Blob Worker → Worker 内 import(blob entry)」；
 * 2. **安装入口**：`pluginInstall: "upload"` → Settings → Plugins 渲染隐藏文件输入（能力结构性证据）；
 * 3. **纯清单插件安装**：`setInputFiles(.json)` → 安全确认 → Installed → 存储落盘；
 * 4. **可执行插件安装**：内联最小隔离插件 → 安全确认 → Installed → 存储带执行面；
 * 5. **执行面真机可用**：reload 后启动路径（`startPlugins` → Blob Worker 加载）仍成功 → 卸载回收；
 * 6. **同进程执行 + 同步贡献**：以 same-process 安装 → reload 后表列表出现插件分组 → 卸载回收；
 * 7. 全程无 console 错误。
 *
 * 两点真机约束（见 §已知限制）：
 * - **不点击 Install 按钮**：它会拉起设备侧系统文件选择器（原生 Activity），自动化无法驱动且会把
 *   WebView 切到后台（实测会令后续抽屉交互失败）；安装流程一律经 `setInputFiles` 直接投递文件
 *   （即隐藏 input + `file.text()` 的真实应用路径，仅跳过 OS 选择器 UI）。
 * - **移动布局（< 1024px）**：Settings 收在顶栏「More」下拉内，表列表在左侧抽屉内。
 */
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  dismissConnectionSettings,
  openAppSession,
  type AppSession,
} from "../helpers/app";
import { expectNoConsoleErrors } from "../console-guard";
import { pluginArtifact, readPluginStore } from "../helpers/plugins";
import { executableFixture, probeManifest, probeSource } from "@mamep2026/e2e-fixtures/storage-probe";
import {
  applicationStorageContent,
  copyWorkspaceToBackup,
  readApplicationStorage,
  tamperStoredPlugin,
} from "@mamep2026/e2e-fixtures/storage-helpers";

/** 可执行插件（单文件 entry：codec + dataType 同步贡献）。 */
const CUSTOM_FC_PLUGIN = "custom-function-code";
/** 纯清单插件（无执行面，仅贡献主题色）。 */
const THEME_PLUGIN = "example-theme";

function executablePackage(manifest: object, entrySource: string): string {
  return JSON.stringify(executableFixture(manifest, entrySource));
}

/** Wrap the real vendor module without changing its codec or wire format. */
function vendorRevision(
  revision: number,
  failActivation = false,
  failImport = false,
): string {
  const id = "memobus-reg-non-contiguous-rw";
  const originalPackage = JSON.parse(
    readFileSync(pluginArtifact(id, `${id}.json`), "utf8"),
  );
  const source: string = originalPackage.entrySource;
  const entrySource = `
const url = URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "text/javascript" }));
let original;
try { original = await import(url); } finally { URL.revokeObjectURL(url); }
export const manifest = { ...original.manifest, version: "1.0.${revision}" };
export function activate(ctx) {
  original.activate(ctx);
  ${failActivation ? 'throw new Error("MEMOBUS activation regression");' : `document.documentElement.dataset.vendorRevision = "${revision}";`}
}
export function deactivate() { delete document.documentElement.dataset.vendorRevision; }
export const handleToolbarAction = original.handleToolbarAction;
`;
  return executablePackage(
    { ...originalPackage.manifest, version: `1.0.${revision}` },
    failImport
      ? 'throw new Error("MEMOBUS import regression");\n' + entrySource
      : entrySource,
  );
}
/** 最小可执行插件：无同步贡献，Manifest 未声明执行需求，因此默认隔离执行。 */
const isolatedManifest = {
  id: "isolated-reload-regression",
  name: "Isolated reload regression",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "Verifies isolated executable plugin restoration",
  platform: { web: true, node: true },
  permissions: [],
  contributes: {},
};
const ISOLATED_PLUGIN_ENTRY = executablePackage(
  isolatedManifest,
  `export const manifest = ${JSON.stringify(isolatedManifest)}; export function activate() {}`,
);

let session: AppSession;

test.beforeAll(async () => {
  session = await openAppSession();
  await dismissConnectionSettings(session.page);
});

test.afterAll(async () => {
  const consoleErrors = session?.consoleErrors ?? [];
  await session?.close();
  expectNoConsoleErrors(consoleErrors);
});

/** 等待应用就绪（reload 之后；启动自动弹出的 Connection Settings 一并收掉）。 */
async function waitForAppReady(): Promise<void> {
  const page = session.page;
  await page.waitForSelector(".register-table-tabs", { timeout: 60_000 });
  await dismissConnectionSettings(page);
}

/** 打开顶栏 Settings（移动布局收进「More」下拉，与 `code-splitting.spec.ts` 同套路）。 */
async function openSettings(): Promise<void> {
  const page = session.page;
  if ((await page.locator(".settings-modal:visible").count()) > 0) {
    return;
  }
  const topbar = page.locator(".mamep-header");
  const more = topbar.getByRole("button", { name: "More", exact: true });
  if ((await more.count()) > 0) {
    await more.click();
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  } else {
    await topbar.getByRole("button", { name: "Settings", exact: true }).click();
  }
  await page.waitForSelector(".settings-modal:visible", {
    timeout: 10_000,
  });
}

/** 打开 设置模态框的 Plugins 页签，返回插件管理区块。 */
async function openPluginsSection() {
  const page = session.page;
  await openSettings();
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: "Plugins" })
    .click();
  const section = page.getByTestId("plugin-manager");
  await expect(section).toBeVisible();
  return section;
}

/** 关闭 设置模态框：优先 Esc（不依赖命中测试），失败回退点关闭按钮。 */
async function closeSettings(): Promise<void> {
  const page = session.page;
  const wrapper = page.locator(".settings-modal");
  if (await wrapper.isHidden()) return;
  try {
    await page.keyboard.press("Escape");
    await expect(wrapper).toBeHidden({ timeout: 8_000 });
  } catch {
    await page
      .locator(".settings-modal .ant-modal-close")
      .first()
      .evaluate((element) => (element as HTMLElement).click());
    await expect(wrapper).toBeHidden({ timeout: 8_000 });
  }
}

/** 打开表列表（移动布局下为左侧抽屉；分组只存在于抽屉内）。 */
async function openTableList(): Promise<void> {
  const page = session.page;
  const toggle = page.getByRole("button", { name: "Open table list" });
  if (await toggle.isVisible()) await toggle.click();
  const options = page.getByRole("button", { name: "Table list options" });
  await expect(options).toBeVisible();
  if (!(await page.locator("[data-sheet-group]").first().isVisible())) {
    await options.click();
    await page.getByRole("menuitem", { name: "Group by table type" }).click();
  }
}

/** 关闭表列表抽屉（等离场动画结束，避免遮罩吞掉后续点击）。 */
async function closeTableList(): Promise<void> {
  const page = session.page;
  await page.keyboard.press("Escape");
  await expect(page.locator(".mamep-mobile-drawer--sidebar")).toBeHidden({
    timeout: 10_000,
  });
}

/** 表列表中的插件贡献分组（同步注册面生效的证据；文案取 i18n `plugins.customFunctionTitle`）。 */
function pluginContribution(page: AppSession["page"]) {
  return page
    .locator(".sheet-sidebar__group-title")
    .filter({ hasText: "Custom FC 65H/66H" });
}

/** 经隐藏文件输入投递插件文件（绕过系统文件选择器）并在安全确认框中确认。 */
async function installPluginByFile(options: {
  filePath?: string;
  /** 内联插件源码；用于无外部产物的最小隔离执行插件。 */
  source?: {
    name: string;
    mimeType: string;
    buffer: Buffer;
  };
  /** 可执行 JSON 插件包：是否预期插件声明同进程执行需求。 */
  sameProcess?: boolean;
}): Promise<void> {
  const page = session.page;
  const file = options.source ?? options.filePath;
  if (file === undefined) throw new Error("插件文件来源不能为空");
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await input.setInputFiles(file);

  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  if (options.sameProcess === true) {
    await expect(
      confirm.getByRole("button", {
        name: "Authorize same-process execution and install",
        exact: true,
      }),
    ).toBeVisible();
  }
  await confirm
    .getByRole("button", {
      name:
        options.sameProcess === true
          ? "Authorize same-process execution and install"
          : "Install",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Plugin installed.", { exact: true }).first(),
  ).toBeVisible({ timeout: 15_000 });
}

/** 卸载列表中的指定插件（按钮与确认框均为 DOM 交互，不涉及系统 UI）。 */
async function uninstallPlugin(pluginName: string): Promise<void> {
  const page = session.page;
  const section = await openPluginsSection();
  const row = section
    .locator(".ant-listy-item")
    .filter({ hasText: pluginName })
    .first();
  await row.getByRole("button", { name: "Uninstall", exact: true }).click();
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await confirm.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(
    page.getByText("Plugin uninstalled.", { exact: true }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(section.getByText(pluginName, { exact: true })).toHaveCount(0);
  await closeSettings();
}

/** 插件存储中的插件记录（按 id）。 */
async function storedPlugin(pluginId: string): Promise<
  | {
      enabled?: boolean;
      executionMode?: string;
      entrySource?: string;
    }
  | undefined
> {
  const stored = (await readPluginStore(session.page)) as {
    plugins?: Array<{ manifest?: { id?: string } }>;
  } | null;
  return stored?.plugins?.find((plugin) => plugin.manifest?.id === pluginId) as
    | { enabled?: boolean; executionMode?: string; entrySource?: string }
    | undefined;
}

test("真机 WebView 支持 Blob Worker 与 Worker 内 blob entry 动态 import（探针证据）", async () => {
  const result = await session.page.evaluate(async () => {
    const entrySource =
      'export const manifest = { id: "e2e-probe" }; export function activate() {}';
    const bootstrap = `
      self.onmessage = async (event) => {
        if (!event.data || event.data.type !== "init") return;
        try {
          const url = URL.createObjectURL(
            new Blob([event.data.entrySource], { type: "text/javascript" }),
          );
          const mod = await import(url);
          self.postMessage({ ok: true, hasManifest: Boolean(mod && mod.manifest) });
        } catch (err) {
          self.postMessage({ ok: false, message: String(err) });
        }
      };
    `;
    return await new Promise<{
      ok: boolean;
      hasManifest?: boolean;
      message?: string;
    }>((resolve) => {
      let worker: Worker;
      try {
        worker = new Worker(
          URL.createObjectURL(
            new Blob([bootstrap], { type: "text/javascript" }),
          ),
        );
      } catch (err) {
        resolve({ ok: false, message: `worker-create: ${String(err)}` });
        return;
      }
      const timer = setTimeout(() => {
        worker.terminate();
        resolve({ ok: false, message: "timeout" });
      }, 8000);
      worker.onmessage = (event) => {
        clearTimeout(timer);
        worker.terminate();
        resolve(event.data as { ok: boolean });
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        worker.terminate();
        resolve({ ok: false, message: `worker-error: ${event.message}` });
      };
      worker.postMessage({ type: "init", entrySource });
    });
  });

  expect(result, `Blob Worker 探测失败：${result.message ?? ""}`).toEqual(
    expect.objectContaining({ ok: true, hasManifest: true }),
  );
});

test("安装入口可用（pluginInstall: upload）：隐藏文件输入与 Install 按钮就位", async () => {
  const page = session.page;
  const section = await openPluginsSection();

  // 隐藏文件输入**仅**在 `pluginInstall === "upload"` 时渲染 → 其存在即能力证据。
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await expect(input).toHaveAttribute("accept", ".json,application/json");
  await expect(
    section.getByRole("button", { name: "Install Plugin" }),
  ).toBeVisible();

  await closeSettings();
});

test("纯清单插件安装闭环（.json）：安全确认 → Installed → 存储落盘", async () => {
  const section = await openPluginsSection();

  await installPluginByFile({
    filePath: pluginArtifact(THEME_PLUGIN, "manifest.json"),
  });

  await expect(
    section.getByText("Example Theme", { exact: true }),
  ).toBeVisible();
  await expect(section.getByText("Installed", { exact: true })).toBeVisible();
  // 持久化：存储中出现该插件（纯清单 → 无 entrySource / executionMode）。
  const stored = await storedPlugin(THEME_PLUGIN);
  expect(stored).toBeDefined();
  expect(stored?.enabled).toBe(true);
  expect(stored?.entrySource).toBeUndefined();

  await closeSettings();
});

test("可执行插件安装闭环（JSON 包，隔离执行）：安全确认 → Installed → 存储带执行面", async () => {
  const section = await openPluginsSection();

  await installPluginByFile({
    source: {
      name: "isolated-reload-regression.json",
      mimeType: "application/json",
      buffer: Buffer.from(ISOLATED_PLUGIN_ENTRY),
    },
  });

  await expect(
    section.getByText("Isolated reload regression", { exact: true }),
  ).toBeVisible();
  // 持久化：entrySource + executionMode 落盘（重启后据此重建执行面）。
  const stored = await storedPlugin("isolated-reload-regression");
  expect(stored?.executionMode).toBe("isolated");
  expect((stored?.entrySource ?? "").length).toBeGreaterThan(0);

  await closeSettings();
});

test("reload 后 isolated 可执行插件仍被真机加载（Blob Worker 路径），卸载后回收", async () => {
  const page = session.page;

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForAppReady();

  // 列表仍显示（entry 加载失败会被跳过并记录错误，插件不会出现在列表里）。
  const section = await openPluginsSection();
  await expect(
    section.getByText("Isolated reload regression", { exact: true }),
  ).toBeVisible();
  await expect(
    section.getByText("Example Theme", { exact: true }),
  ).toBeVisible();
  await closeSettings();

  await uninstallPlugin("Isolated reload regression");
  expect(await storedPlugin("isolated-reload-regression")).toBeUndefined();
});

test("same-process 可执行插件贡献在真机生效（表列表出现插件分组），卸载后回收", async () => {
  const page = session.page;

  await openPluginsSection();
  await installPluginByFile({
    filePath: pluginArtifact(CUSTOM_FC_PLUGIN, `${CUSTOM_FC_PLUGIN}.json`),
    sameProcess: true,
  });
  expect((await storedPlugin(CUSTOM_FC_PLUGIN))?.executionMode).toBe(
    "same-process",
  );
  await closeSettings();

  // 重载后由存储重建同进程执行面 → 同步贡献（codec / tableType）注册 → 表列表出现分组。
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForAppReady();
  await openTableList();
  await expect(pluginContribution(page)).toBeVisible({ timeout: 15_000 });
  await closeTableList();

  await uninstallPlugin("Custom Function Code");
  // 贡献回收：分组节点从 DOM 消失（表列表已渲染过，可直接断言）。
  await expect(pluginContribution(page)).toHaveCount(0);
  expect(await storedPlugin(CUSTOM_FC_PLUGIN)).toBeUndefined();
});

test("vendor MEMOBUS approval, disable, reload and uninstall remove stale contributions", async () => {
  const page = session.page;
  const id = "memobus-reg-non-contiguous-rw";
  const name = "Memobus Register Non-contiguous R/W";
  const contribution = page
    .locator(".sheet-sidebar__group-title")
    // 表列表分组来自 tableType.titleKey，而不是插件显示名。
    .filter({ hasText: "Memobus registers · Non-Contiguous R/W" });
  try {
    await openPluginsSection();
    await installPluginByFile({
      filePath: pluginArtifact(id, `${id}.json`),
      sameProcess: true,
    });
    expect((await storedPlugin(id))?.executionMode).toBe("same-process");
    await closeSettings();
    await openTableList();
    await expect(contribution).toBeVisible();
    await closeTableList();
    const manager = await openPluginsSection();
    const toggle = manager
      .locator(".ant-listy-item")
      .filter({ hasText: name })
      .getByRole("switch");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(async () => (await storedPlugin(id))?.enabled)
      .toBe(false);
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAppReady();
    await openTableList();
    await expect(contribution).toHaveCount(0);
    await closeTableList();
    await openPluginsSection();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await closeSettings();
    await openTableList();
    await expect(contribution).toBeVisible();
    await closeTableList();
  } finally {
    // try 内任一断言失败时，表列表可能仍处于打开状态；先收起遮罩，
    // 避免 finally 的卸载清理覆盖原始失败原因。
    await closeTableList();
    if (await storedPlugin(id)) await uninstallPlugin(name);
  }
  await openTableList();
  await expect(contribution).toHaveCount(0);
  await closeTableList();
  expect(await storedPlugin(id)).toBeUndefined();
});

test("vendor MEMOBUS source replacement and activation failure preserve other plugins", async () => {
  const info = test.info();
  const page = session.page;
  const id = "memobus-reg-non-contiguous-rw";
  const name = "Memobus Register Non-contiguous R/W";
  const vendorGroup = page
    .locator(".sheet-sidebar__group-title")
    .filter({ hasText: "Memobus registers · Non-Contiguous R/W" });
  const installRevision = async (revision: number, fail = false) => {
    await openPluginsSection();
    await installPluginByFile({
      sameProcess: true,
      source: {
        name: `vendor-${revision}.json`,
        mimeType: "application/json",
        buffer: Buffer.from(vendorRevision(revision, fail)),
      },
    });
    await expect
      .poll(async () => (await storedPlugin(id))?.entrySource)
      .toBe(vendorRevision(revision, fail));
  };
  const disableVendor = async () => {
    const manager = await openPluginsSection();
    const toggle = manager
      .locator(".ant-listy-item")
      .filter({ hasText: name })
      .getByRole("switch");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(async () => (await storedPlugin(id))?.enabled)
      .toBe(false);
  };
  try {
    await openPluginsSection();
    await installPluginByFile({
      sameProcess: true,
      filePath: pluginArtifact(CUSTOM_FC_PLUGIN, `${CUSTOM_FC_PLUGIN}.json`),
    });
    await installRevision(1);
    await expect(page.locator("html")).toHaveAttribute(
      "data-vendor-revision",
      "1",
    );
    await disableVendor();
    await closeSettings();
    await openTableList();
    await expect(vendorGroup).toHaveCount(0);
    await expect(pluginContribution(page)).toBeVisible();
    await closeTableList();

    // Replacement uses the supported disabled-plugin install path and fresh consent.
    await openPluginsSection();
    const previous = await storedPlugin(id);
    await page.getByTestId("plugin-manifest-file-input").setInputFiles({
      name: "vendor-2.json",
      mimeType: "application/json",
      buffer: Buffer.from(vendorRevision(2)),
    });
    const dialog = page
      .locator(".ant-modal-container")
      .filter({ hasText: "Install this plugin?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await storedPlugin(id)).toEqual(previous);
    await installRevision(2);
    await expect(page.locator("html")).toHaveAttribute(
      "data-vendor-revision",
      "2",
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAppReady();
    await expect(page.locator("html")).toHaveAttribute(
      "data-vendor-revision",
      "2",
    );
    await openTableList();
    await expect(vendorGroup).toHaveCount(1);
    await expect(pluginContribution(page)).toBeVisible();
    await closeTableList();

    await disableVendor();
    await installRevision(3, true);
    await expect
      .poll(async () => (await storedPlugin(id))?.enabled)
      .toBe(false);
    await expect(page.getByTestId("plugin-manager")).toContainText(
      "MEMOBUS activation regression",
    );
    await info.attach("vendor-failure-storage", {
      body: JSON.stringify(await readPluginStore(page)),
      contentType: "application/json",
    });
    await closeSettings();
    await openTableList();
    await expect(vendorGroup).toHaveCount(0);
    await expect(pluginContribution(page)).toBeVisible();
    await closeTableList();
    await installRevision(4);
    await expect(page.locator("html")).toHaveAttribute(
      "data-vendor-revision",
      "4",
    );
    await closeSettings();
    await openTableList();
    await expect(vendorGroup).toHaveCount(1);
    await expect(pluginContribution(page)).toBeVisible();
    await closeTableList();
    await openPluginsSection();
    const retained = await storedPlugin(id);
    await page.getByTestId("plugin-manifest-file-input").setInputFiles({
      name: "vendor-import-failure.json",
      mimeType: "application/json",
      buffer: Buffer.from(vendorRevision(5, false, true)),
    });
    const importDialog = page
      .locator(".ant-modal-container")
      .filter({ hasText: "Install this plugin?" });
    await expect(importDialog).toBeVisible();
    await importDialog
      .getByRole("button", {
        name: "Authorize same-process execution and install",
      })
      .click();
    await expect(page.locator(".ant-message-error").last()).toBeVisible();
    expect(await storedPlugin(id)).toEqual(retained);
    await expect(page.locator("html")).toHaveAttribute(
      "data-vendor-revision",
      "4",
    );
    await info.attach("vendor-recovered-storage", {
      body: JSON.stringify(await readPluginStore(page)),
      contentType: "application/json",
    });
  } finally {
    await closeTableList();
    try {
      if (await storedPlugin(id)) await uninstallPlugin(name);
    } finally {
      if (await storedPlugin(CUSTOM_FC_PLUGIN))
        await uninstallPlugin("Custom Function Code");
    }
    expect(await storedPlugin(id)).toBeUndefined();
    expect(await storedPlugin(CUSTOM_FC_PLUGIN)).toBeUndefined();
    await expect(vendorGroup).toHaveCount(0);
  }
});

test("isolated plugin cannot access workspace, backup or consent, including after reload", async () => {
  const page = session.page;
  const info = test.info();
  try {
    const section = await openPluginsSection();
    await expect
      .poll(async () => (await readApplicationStorage(page)).workspace)
      .not.toBeNull();
    await copyWorkspaceToBackup(page);
    const before = await readApplicationStorage(page);
    await page.getByTestId("plugin-manifest-file-input").setInputFiles({
      name: "storage-isolation.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(executableFixture(probeManifest, probeSource))),
    });
    const dialog = page
      .locator(".ant-modal-container")
      .filter({ hasText: "Install this plugin?" });
    await expect(dialog).toContainText("Storage isolation regression");
    expect(await readApplicationStorage(page)).toEqual(before);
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
    await expect(row.getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect
      .poll(
        async () =>
          (await storedPlugin("storage-isolation-regression"))?.executionMode,
      )
      .toBe("isolated");
    const installed = await readApplicationStorage(page);
    expect(installed.workspace).toEqual(before.workspace);
    expect(installed["workspace-backup"]).toEqual(before["workspace-backup"]);
    await info.attach("storage-install-evidence", {
      body: Buffer.from(JSON.stringify({ before, installed }, null, 2)),
      contentType: "application/json",
    });
    await page.reload();
    await waitForAppReady();
    await openPluginsSection();
    await expect(row.getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(1);
    const restored = await readApplicationStorage(page);
    await info.attach("storage-reload-evidence", {
      body: Buffer.from(JSON.stringify(restored, null, 2)),
      contentType: "application/json",
    });
    expect(applicationStorageContent(restored)).toEqual(
      applicationStorageContent(installed),
    );

    await tamperStoredPlugin(page, "mode", "storage-isolation-regression");
    await page.reload();
    await waitForAppReady();
    await openPluginsSection();
    await expect(row.getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await expect(
      row.getByRole("button", { name: "Review permissions" }),
    ).toBeVisible();
    await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(0);
  } finally {
    try {
      await info.attach("storage-final-evidence", {
        body: Buffer.from(
          JSON.stringify(await readApplicationStorage(page), null, 2),
        ),
        contentType: "application/json",
      });
    } finally {
      if (await storedPlugin("storage-isolation-regression")) {
        await uninstallPlugin("Storage isolation regression");
      }
      expect(
        await storedPlugin("storage-isolation-regression"),
      ).toBeUndefined();
      await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(
        0,
      );
    }
  }
});

for (const change of ["source", "approval"] as const) {
  test(`SEC-02 restore rejects ${change} changes before importing executable code`, async () => {
    const info = test.info();
    const page = session.page;
    const id = "isolated-reload-regression";
    const name = "Isolated reload regression";
    try {
      await openPluginsSection();
      await installPluginByFile({
        source: {
          name: `${id}.json`,
          mimeType: "application/json",
          buffer: Buffer.from(ISOLATED_PLUGIN_ENTRY),
        },
      });
      await expect
        .poll(async () => (await storedPlugin(id))?.enabled)
        .toBe(true);
      await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(
        1,
      );
      await copyWorkspaceToBackup(page);
      const before = await readApplicationStorage(page);
      await tamperStoredPlugin(page, change, id);
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForAppReady();
      const manager = await openPluginsSection();
      const row = manager.locator(".ant-listy-item").filter({ hasText: name });
      await expect(row.getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "false",
      );
      await expect(
        row.getByRole("button", { name: "Review permissions" }),
      ).toBeVisible();
      await expect(page.locator('iframe[title="Plugin runtime"]')).toHaveCount(
        0,
      );
      expect(
        await page.locator("html").getAttribute("data-unapproved-plugin"),
      ).toBeNull();
      const after = await readApplicationStorage(page);
      for (const key of ["workspace", "workspace-backup"]) {
        expect(applicationStorageContent(after)[key]).toEqual(
          applicationStorageContent(before)[key],
        );
      }
      // Rejected restoration keeps the source available for explicit review.
      expect((await storedPlugin(id))?.entrySource).toBe(
        change === "source"
          ? 'document.documentElement.dataset.unapprovedPlugin = "executed";\n' +
              JSON.parse(ISOLATED_PLUGIN_ENTRY).entrySource
          : JSON.parse(ISOLATED_PLUGIN_ENTRY).entrySource,
      );
      await info.attach("restore-evidence", {
        body: Buffer.from(JSON.stringify({ change, before, after }, null, 2)),
        contentType: "application/json",
      });
    } finally {
      try {
        await info.attach("final-storage", {
          body: Buffer.from(
            JSON.stringify(await readApplicationStorage(page), null, 2),
          ),
          contentType: "application/json",
        });
      } finally {
        if (await storedPlugin(id)) await uninstallPlugin(name);
        expect(await storedPlugin(id)).toBeUndefined();
      }
    }
  });
}
