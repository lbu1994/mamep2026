import {
  createDesktopHarness,
} from "@mamep2026/e2e-fixtures/desktop-app";
import { findPluginArtifact } from "@mamep2026/e2e-fixtures/plugin-projects";
import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../../..");
const PLUGIN_ID = "memobus-reg-non-contiguous-rw";
const PLUGIN_NAME = "Memobus Register Non-contiguous R/W";
const TABLE_NAME = "Memobus registers · Non-Contiguous R/W";

let harness: Awaited<ReturnType<typeof createDesktopHarness>>;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  harness = await createDesktopHarness("electron");
  const launched = await harness.launch();
  app = launched.app;
  page = launched.page;
  const artifact = findPluginArtifact(
    REPO_ROOT,
    PLUGIN_ID,
    `${PLUGIN_ID}.json`,
  );
  // 系统文件对话框不可自动化：主进程 dialog.showOpenDialog 桩 → 插件产物路径。
  await app.evaluate(async ({ dialog }, sourcePath) => {
    (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog =
      async () => ({ canceled: false, filePaths: [sourcePath] });
  }, artifact);
});

test.afterAll(async () => {
  await harness.dispose();
});

/** 打开 设置模态框的 Plugins 页签。 */
async function openPluginsSection() {
  await page
    .getByRole("button", { name: "Settings", exact: true })
    .evaluate((el) => (el as HTMLElement).click());
  await page.waitForSelector(".settings-modal:visible", { timeout: 5000 });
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
  await expect(page.locator(".settings-modal")).toBeHidden();
}

test("vendor RTU contributions and host state follow enable, disable and uninstall", async () => {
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
  const state = manager.getByTestId(`host-plugin-state-${PLUGIN_ID}`);
  const row = manager
    .locator(".ant-listy-item")
    .filter({ hasText: PLUGIN_NAME });
  await expect(state).toContainText("Host: active");
  await closeSettings();
  await groupTablesByType(page);
  const table = page.getByRole("button", {
    name: TABLE_NAME,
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
});
