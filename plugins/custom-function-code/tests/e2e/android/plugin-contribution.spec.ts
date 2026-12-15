import {
  dismissConnectionSettings,
  openAppSession,
  type AppSession,
} from "@mamep2026/e2e-android/app";
import { findPluginArtifact } from "@mamep2026/e2e-fixtures/plugin-projects";
import { expect, test } from "@playwright/test";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../..");
const PLUGIN_ID = "custom-function-code";
const PLUGIN_NAME = "Custom Function Code";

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

/** 表列表中的插件贡献分组。 */
function pluginContribution(page: AppSession["page"]) {
  return page
    .locator(".sheet-sidebar__group-title")
    .filter({ hasText: "Custom FC 65H/66H" });
}

/** 经隐藏文件输入投递插件文件并在安全确认框中授权同进程执行。 */
async function installPluginByFile(filePath: string): Promise<void> {
  const page = session.page;
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await input.setInputFiles(filePath);

  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(confirm).toBeVisible({ timeout: 15_000 });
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
  await expect(
    page.getByText("Plugin installed.", { exact: true }).first(),
  ).toBeVisible({ timeout: 15_000 });
}

/** 卸载列表中的指定插件。 */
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
  const stored = (await session.page.evaluate(async () => {
    return await new Promise<unknown>((resolve) => {
      const request = indexedDB.open("mamep2026", 1);
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("kv", "readonly");
        const get = tx.objectStore("kv").get("plugins-v0");
        get.onsuccess = () => resolve(get.result ?? null);
        get.onerror = () => resolve(null);
      };
    });
  })) as { plugins?: Array<{ manifest?: { id?: string } }> } | null;
  return stored?.plugins?.find((plugin) => plugin.manifest?.id === pluginId) as
    | {
        enabled?: boolean;
        executionMode?: string;
        resources?: Array<{ content: string }>;
      }
    | undefined;
}

test("same-process 插件贡献在真机生效，卸载后回收", async () => {
  const page = session.page;
  const artifact = findPluginArtifact(
    REPO_ROOT,
    PLUGIN_ID,
    `${PLUGIN_ID}.json`,
  );

  await openPluginsSection();
  await installPluginByFile(artifact);
  expect((await storedPlugin(PLUGIN_ID))?.executionMode).toBe("same-process");
  await closeSettings();

  // 重载后由存储重建同进程执行面 → 同步贡献（codec / tableType）注册 → 表列表出现分组。
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForAppReady();
  await openTableList();
  await expect(pluginContribution(page)).toBeVisible({ timeout: 15_000 });
  await closeTableList();

  await uninstallPlugin(PLUGIN_NAME);
  // 贡献回收：分组节点从 DOM 消失（表列表已渲染过，可直接断言）。
  await expect(pluginContribution(page)).toHaveCount(0);
  expect(await storedPlugin(PLUGIN_ID)).toBeUndefined();
});
