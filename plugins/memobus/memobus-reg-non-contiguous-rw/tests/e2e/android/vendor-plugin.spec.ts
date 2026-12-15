import {
  dismissConnectionSettings,
  openAppSession,
  type AppSession,
} from "@mamep2026/e2e-android/app";
import { findPluginArtifact } from "@mamep2026/e2e-fixtures/plugin-projects";
import { executableFixture } from "@mamep2026/e2e-fixtures/storage-probe";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../../..");
const PLUGIN_ID = "memobus-reg-non-contiguous-rw";
const PLUGIN_NAME = "Memobus Register Non-contiguous R/W";
const TABLE_NAME = "Memobus registers · Non-Contiguous R/W";

/** 与本插件无关的纯清单插件，用于验证替换/失败时其他插件不受影响。 */
const OTHER_PLUGIN_ID = "e2e-other-plugin";
const OTHER_PLUGIN_NAME = "E2E Other Plugin";
const OTHER_PLUGIN_PACKAGE = JSON.stringify({
  format: "mamep-plugin",
  schemaVersion: 0,
  manifest: {
    id: OTHER_PLUGIN_ID,
    name: OTHER_PLUGIN_NAME,
    version: "1.0.0",
    apiVersion: "0.0",
    description: "Unrelated plugin used to verify vendor replacement isolation.",
    platform: { web: true, node: false },
    requiredCapabilities: [],
    permissions: [],
    contributes: {},
  },
});

let session: AppSession;

test.beforeAll(async () => {
  session = await openAppSession();
  await dismissConnectionSettings(session.page);
});

test.afterAll(async () => {
  const consoleErrors = session?.consoleErrors ?? [];
  await session?.close();
  expect(consoleErrors).toEqual([]);
});

/** 等待应用就绪（reload 之后；启动自动弹出的 Connection Settings 一并收掉）。 */
async function waitForAppReady(): Promise<void> {
  const page = session.page;
  await page.waitForSelector(".register-table-tabs", { timeout: 60_000 });
  await dismissConnectionSettings(page);
}

/** 打开顶栏 Settings（移动布局收进「More」下拉）。 */
async function openSettings(): Promise<void> {
  const page = session.page;
  if ((await page.locator(".settings-modal:visible").count()) > 0) return;
  const topbar = page.locator(".mamep-header");
  const more = topbar.getByRole("button", { name: "More", exact: true });
  if ((await more.count()) > 0) {
    await more.click();
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  } else {
    await topbar.getByRole("button", { name: "Settings", exact: true }).click();
  }
  await page.waitForSelector(".settings-modal:visible", { timeout: 10_000 });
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

/** 关闭 设置模态框：优先 Esc，失败回退点关闭按钮。 */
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

/** 读取浏览器端插件存储（断言持久化用）。 */
async function readPluginStore(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const request = indexedDB.open("mamep2026", 1);
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
          const database = request.result;
          const read = database
            .transaction("kv")
            .objectStore("kv")
            .get("plugins-v0");
          read.onsuccess = () => {
            database.close();
            resolve(read.result);
          };
          read.onerror = () => {
            database.close();
            resolve(null);
          };
        };
      }),
  );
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
      resources?: Array<{ content: string }>;
    }
  | undefined
> {
  const stored = (await readPluginStore(session.page)) as {
    plugins?: Array<{ manifest?: { id?: string } }>;
  } | null;
  return stored?.plugins?.find((plugin) => plugin.manifest?.id === pluginId) as
    | {
        enabled?: boolean;
        executionMode?: string;
        resources?: Array<{ content: string }>;
      }
    | undefined;
}

function executablePackage(manifest: object, entrySource: string): string {
  return JSON.stringify(executableFixture(manifest, entrySource));
}

/** Wrap the real vendor module without changing its codec or wire format. */
function vendorRevision(
  revision: number,
  failActivation = false,
  failImport = false,
): string {
  const originalPackage = JSON.parse(
    readFileSync(
      findPluginArtifact(REPO_ROOT, PLUGIN_ID, `${PLUGIN_ID}.json`),
      "utf8",
    ),
  );
  const source: string = originalPackage.resources[0].content;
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
export const executeCommand = original.executeCommand;
`;
  return executablePackage(
    { ...originalPackage.manifest, version: `1.0.${revision}` },
    failImport
      ? 'throw new Error("MEMOBUS import regression");\n' + entrySource
      : entrySource,
  );
}

test("vendor MEMOBUS approval, disable, reload and uninstall remove stale contributions", async () => {
  const page = session.page;
  const contribution = page
    .locator(".sheet-sidebar__group-title")
    // 表列表分组来自 tableType.titleKey，而不是插件显示名。
    .filter({ hasText: TABLE_NAME });
  try {
    await openPluginsSection();
    await installPluginByFile({
      filePath: findPluginArtifact(REPO_ROOT, PLUGIN_ID, `${PLUGIN_ID}.json`),
      sameProcess: true,
    });
    expect((await storedPlugin(PLUGIN_ID))?.executionMode).toBe("same-process");
    await closeSettings();
    await openTableList();
    await expect(contribution).toBeVisible();
    await closeTableList();
    const manager = await openPluginsSection();
    const toggle = manager
      .locator(".ant-listy-item")
      .filter({ hasText: PLUGIN_NAME })
      .getByRole("switch");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(async () => (await storedPlugin(PLUGIN_ID))?.enabled)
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
    if (await storedPlugin(PLUGIN_ID)) await uninstallPlugin(PLUGIN_NAME);
  }
  await openTableList();
  await expect(contribution).toHaveCount(0);
  await closeTableList();
  expect(await storedPlugin(PLUGIN_ID)).toBeUndefined();
});

test("vendor MEMOBUS source replacement and activation failure preserve other plugins", async () => {
  const info = test.info();
  const page = session.page;
  const vendorGroup = page
    .locator(".sheet-sidebar__group-title")
    .filter({ hasText: TABLE_NAME });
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
      .poll(
        async () => (await storedPlugin(PLUGIN_ID))?.resources?.[0]?.content,
      )
      .toBe(vendorRevision(revision, fail));
  };
  const disableVendor = async () => {
    const manager = await openPluginsSection();
    const toggle = manager
      .locator(".ant-listy-item")
      .filter({ hasText: PLUGIN_NAME })
      .getByRole("switch");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(async () => (await storedPlugin(PLUGIN_ID))?.enabled)
      .toBe(false);
  };
  try {
    await openPluginsSection();
    await installPluginByFile({
      source: {
        name: `${OTHER_PLUGIN_ID}.json`,
        mimeType: "application/json",
        buffer: Buffer.from(OTHER_PLUGIN_PACKAGE),
      },
    });
    await closeSettings();
    await installRevision(1);
    await expect(page.locator("html")).toHaveAttribute(
      "data-vendor-revision",
      "1",
    );
    await disableVendor();
    await closeSettings();
    await openTableList();
    await expect(vendorGroup).toHaveCount(0);
    expect(await storedPlugin(OTHER_PLUGIN_ID)).toBeDefined();
    await closeTableList();

    // Replacement uses the supported disabled-plugin install path and fresh consent.
    await openPluginsSection();
    const previous = await storedPlugin(PLUGIN_ID);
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
    expect(await storedPlugin(PLUGIN_ID)).toEqual(previous);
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
    expect(await storedPlugin(OTHER_PLUGIN_ID)).toBeDefined();
    await closeTableList();

    await disableVendor();
    await installRevision(3, true);
    await expect
      .poll(async () => (await storedPlugin(PLUGIN_ID))?.enabled)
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
    expect(await storedPlugin(OTHER_PLUGIN_ID)).toBeDefined();
    await closeTableList();
    await installRevision(4);
    await expect(page.locator("html")).toHaveAttribute(
      "data-vendor-revision",
      "4",
    );
    await closeSettings();
    await openTableList();
    await expect(vendorGroup).toHaveCount(1);
    expect(await storedPlugin(OTHER_PLUGIN_ID)).toBeDefined();
    await closeTableList();
    await openPluginsSection();
    const retained = await storedPlugin(PLUGIN_ID);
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
    expect(await storedPlugin(PLUGIN_ID)).toEqual(retained);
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
    if (await storedPlugin(PLUGIN_ID)) await uninstallPlugin(PLUGIN_NAME);
    expect(await storedPlugin(PLUGIN_ID)).toBeUndefined();
    await expect(vendorGroup).toHaveCount(0);
    if (await storedPlugin(OTHER_PLUGIN_ID))
      await uninstallPlugin(OTHER_PLUGIN_NAME);
  }
});
