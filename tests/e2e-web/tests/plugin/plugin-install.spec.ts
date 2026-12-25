/**
 * 插件安装入口 e2e（mockTransport=1，浏览器端，PRD §8.3 P1）。
 * 覆盖：
 * - 安装成功：Settings → Plugins 页签 → Install Plugin → 客户端文件选择 → §6.10.4 安全确认弹窗
 *   （来源/版本/权限/平台/风险）→ 确认 → 列表出现「Installed」标签；
 * - 坏文件：非法 JSON / schema 不合法 → 报错且不注册；
 * - 取消安全确认：不注册；
 * - 重启持久化：安装 + 启停状态经 IndexedDB 落盘，reload 后仍在（Installed 标签 + 启用开关）；
 * - 全程无 console 错误。
 * 插件管理并入 Settings（删除顶栏 Plugin Manager 入口），助手按 Settings → Plugins 导航。
 * 注意：隐藏文件输入框随插件管理区块挂载（在 Settings 的 Plugins 页签内），安装前必须先打开该页签。
 */
import { executableFixture } from "@mamep2026/e2e-fixtures/storage-probe";
import { expect, test, type Page } from "../helpers/test";
import { waitForAutosave } from "../helpers/autosave";

const BASE_URL =
  "http://localhost:" +
  (process.env.MAMEP_E2E_PORT ?? 5173) +
  "/?mockTransport=1";

const manifest = {
  id: "e2e-installed",
  name: "E2E Installed",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "Installed via the plugin install e2e.",
  author: "E2E Team",
  platform: { web: true, node: false },
  permissions: ["ui-contribution"],
  contributes: { panels: [] },
};

async function openApp(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
}

/** 打开 设置模态框的 Plugins 页签，返回插件管理区块定位器
 * （插件管理由独立弹窗并入 Settings）。 */
async function openPluginManager(page: Page) {
  if ((await page.locator(".settings-modal:visible").count()) === 0) {
    await page
      .getByRole("button", { name: "Settings", exact: true })
      .evaluate((el) => (el as HTMLElement).click());
    await page.waitForSelector(".settings-modal:visible", {
      timeout: 5000,
    });
  }
  await page
    .locator(".settings-modal")
    .getByRole("tab", { name: "Plugins" })
    .click();
  const section = page.getByTestId("plugin-manager");
  await expect(section).toBeVisible();
  return section;
}

/** 经隐藏文件输入选择 manifest JSON（浏览器端 pluginInstall === "upload" 路径）。 */
async function pickManifestFile(
  page: Page,
  name: string,
  content: string,
): Promise<void> {
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await input.setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(content, "utf8"),
  });
}

/** 等待 §6.10.4 安全确认弹窗出现并返回定位器。 */
async function confirmModal(page: Page) {
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(confirm).toBeVisible();
  return confirm;
}

test("安装成功：文件选择 → 安全确认 → 确认后注册并显示 Installed 标签", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await openApp(page);
  const modal = await openPluginManager(page);

  await modal.getByRole("button", { name: "Install Plugin" }).click();
  await pickManifestFile(page, "plugin.json", JSON.stringify({ format: "mamep-plugin", schemaVersion: 0, manifest }));

  // 安全确认展示来源/版本/权限/平台（§6.10.4）。
  const confirm = await confirmModal(page);
  await expect(confirm).toContainText("E2E Installed");
  await expect(confirm).toContainText("1.0.0");
  await expect(confirm).toContainText("UI Contribution");

  // 确认安装。
  await confirm.getByRole("button", { name: "Install", exact: true }).click();
  await expect(confirm).toBeHidden();

  // 列表出现安装的插件 + Installed 标签。
  await expect(modal).toContainText("E2E Installed");
  await expect(modal).toContainText("Installed");
  expect(errors).toEqual([]);
});

test("合并包：一次确认安装全部插件", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  const executableManifest = {
    ...manifest,
    id: "e2e-bundle-executable",
    name: "E2E Bundle Executable",
    executionRequirements: {
      version: 0,
      requiredExecution: "isolated",
      reason: "Runs a no-op entry.",
    },
  };
  const entrySource = `export const manifest = ${JSON.stringify(executableManifest)};\nexport function activate() {}`;
  const bundle = {
    format: "mamep-plugin-bundle",
    schemaVersion: 0,
    plugins: [
      {
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest: {
          ...manifest,
          id: "e2e-bundle-manifest",
          name: "E2E Bundle Manifest",
        },
      },
      executableFixture(executableManifest, entrySource),
    ],
  };

  await openApp(page);
  const modal = await openPluginManager(page);
  await modal.getByRole("button", { name: "Install Plugin" }).click();
  await pickManifestFile(page, "bundle.json", JSON.stringify(bundle));

  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install 2 plugins?" });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText("E2E Bundle Manifest");
  await expect(confirm).toContainText("E2E Bundle Executable");
  await confirm.getByRole("button", { name: "Install all", exact: true }).click();
  await expect(confirm).toBeHidden();

  await expect(modal).toContainText("E2E Bundle Manifest");
  await expect(modal).toContainText("E2E Bundle Executable");
  expect(errors).toEqual([]);
});

test("bundle review scrolls as one list and keeps both actions visible", async ({ page }) => {
  await openApp(page);
  const manager = await openPluginManager(page);
  await manager.getByRole("button", { name: "Install Plugin" }).click();
  const plugins = Array.from({ length: 6 }, (_, index) => ({
    format: "mamep-plugin",
    schemaVersion: 0,
    manifest: { ...manifest, id: `review-${index}`, name: `Installation preview ${index}` },
  }));
  await pickManifestFile(
    page,
    "review.json",
    JSON.stringify({ format: "mamep-plugin-bundle", schemaVersion: 0, plugins }),
  );
  const dialog = page.locator(".plugin-install");
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const install = dialog.getByRole("button", { name: "Install all" });
  await expect(cancel).toBeFocused();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 600 });
    const body = dialog.locator(".ant-modal-confirm-content");
    await expect.poll(() => body.evaluate((element) => {
      const scrollers = [element, ...element.querySelectorAll("*")].filter(
        (node) => node.scrollHeight > node.clientHeight &&
          ["auto", "scroll"].includes(getComputedStyle(node).overflowY),
      );
      return scrollers.length === 1 && scrollers[0] === element &&
        element.scrollWidth <= element.clientWidth;
    })).toBe(true);
    for (const index of [0, 5]) {
      const name = dialog.getByText(`Installation preview ${index}`);
      await name.scrollIntoViewIfNeeded();
      await expect(name).toBeInViewport({ ratio: 1 });
      await expect(dialog.locator(".ant-modal-confirm-title")).toBeInViewport({ ratio: 1 });
      await expect(cancel).toBeInViewport({ ratio: 1 });
      await expect(install).toBeInViewport({ ratio: 1 });
    }
  }
  await cancel.click();
  await expect(dialog).toBeHidden();
  await expect(manager).not.toContainText("Installation preview");
});

test("坏文件：非法 JSON 报错且不注册", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await openApp(page);
  const modal = await openPluginManager(page);
  await modal.getByRole("button", { name: "Install Plugin" }).click();

  await pickManifestFile(page, "bad.json", "{ not-json");
  // 包解析失败统一使用 errors.pluginPackageInvalid（见 plugin-package.ts 的 PLUGIN_PACKAGE_INVALID）。
  await expect(
    page.getByText(
      "The plugin package or source integrity check is invalid. Rebuild or obtain the original package.",
    ),
  ).toBeVisible();
  // 断言按目标插件名（插件一律手动安装，不与任何随包插件混同）。
  await expect(modal).not.toContainText("E2E Installed");
  expect(errors).toEqual([]);
});

test("取消安全确认：不注册", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await openApp(page);
  const modal = await openPluginManager(page);
  await modal.getByRole("button", { name: "Install Plugin" }).click();
  await pickManifestFile(page, "plugin.json", JSON.stringify({ format: "mamep-plugin", schemaVersion: 0, manifest }));

  const confirm = await confirmModal(page);
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();

  await expect(modal).not.toContainText("E2E Installed");
  expect(errors).toEqual([]);
});

test("重启持久化：安装 + 启停状态 reload 后仍在", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await openApp(page);
  let modal = await openPluginManager(page);
  await modal.getByRole("button", { name: "Install Plugin" }).click();
  await pickManifestFile(page, "plugin.json", JSON.stringify({ format: "mamep-plugin", schemaVersion: 0, manifest }));
  const confirm = await confirmModal(page);
  await confirm.getByRole("button", { name: "Install", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(modal).toContainText("Installed");

  // 关闭插件为禁用态（持久化 enabled=false）。
  const switchControl = modal
    .locator(".ant-listy-item")
    .filter({ hasText: "E2E Installed" })
    .locator(".ant-switch");
  await switchControl.click();

  // 等 IndexedDB 自动保存落盘（防抖）再 reload（踩坑）。
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });

  // 重开 Settings → Plugins：插件仍在且为禁用态。
  modal = await openPluginManager(page);
  await expect(modal).toContainText("E2E Installed");
  await expect(modal).toContainText("Installed");
  const restoredSwitch = modal
    .locator(".ant-listy-item")
    .filter({ hasText: "E2E Installed" })
    .locator(".ant-switch");
  const checked = await restoredSwitch.evaluate((el) =>
    el.classList.contains("ant-switch-checked"),
  );
  // 安装时关闭 → 持久化 enabled=false，reload 后应保持未勾选。
  expect(checked).toBe(false);
  expect(errors).toEqual([]);
});

test("卸载：确认后从列表移除并提示成功", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await openApp(page);
  const modal = await openPluginManager(page);

  //插件一律由用户手动安装（无随包插件）→ 初始为空态。
  await expect(modal).toContainText("No plugins installed.");

  // 安装一个插件。
  await modal.getByRole("button", { name: "Install Plugin" }).click();
  await pickManifestFile(page, "plugin.json", JSON.stringify({ format: "mamep-plugin", schemaVersion: 0, manifest }));
  let confirm = await confirmModal(page);
  await confirm.getByRole("button", { name: "Install", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(modal).toContainText("E2E Installed");

  // 卸载：installed 行出现卸载按钮 → 确认。
  const installedRow = modal
    .locator(".ant-listy-item")
    .filter({ hasText: "E2E Installed" });
  await installedRow.getByRole("button", { name: "Uninstall", exact: true }).click();
  confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(confirm).toBeHidden();

  // 列表不再包含该插件；成功提示出现。
  await expect(modal).not.toContainText("E2E Installed");
  await expect(page.getByText("Plugin uninstalled.")).toBeVisible();

  // 等操作之后的自动保存落盘再 reload → 卸载后插件仍不出现（原「卸载持久化」用例并入此处）。
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  const reopened = await openPluginManager(page);
  await expect(reopened).not.toContainText("E2E Installed");
  expect(errors).toEqual([]);
});
