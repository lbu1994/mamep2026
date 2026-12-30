/**
 * panels 贡献示例插件 e2e（mockTransport=1，浏览器端）。
 *
 * 覆盖：
 * - 安装 `example-panel`（页面插件，`ui-contribution` 权限）→ 底部面板出现「Plugins」页签，
 *   页签内渲染面板区块（点击计数与独立设置页）；
 * - 卸载后贡献回收 → 底部面板的「Plugins」页签消失；
 * - 全程无 console 错误。
 *
 * Run `pnpm build:plugins` first (`plugins/example-panel/release/manifest.json`).
 * `pnpm --filter @mamep2026/example-panel test:e2e:web` 已自动先构建。
 * 标题解析优先级（插件自带 `title` → 英文）由单测覆盖
 * （`packages/presentation/ui/src/features/plugin/plugin-title.test.ts`、`plugin-contributions.test.tsx`），
 * 本 spec 负责「贡献 → 界面接线」的端到端验证。
 */
import { expect, test, type Page } from "@playwright/test";
import {
  closeSettings,
  installPluginFile,
  openPluginsSection,
  pluginArtifact,
} from "@mamep2026/e2e-web/helpers/manual-plugins";

const BASE_URL =
  "http://localhost:" +
  (process.env.MAMEP_E2E_PORT ?? 5173) +
  "/?mockTransport=1";
const PLUGIN_NAME = "Example Panel";

async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  await page.goto(BASE_URL);
  // Mock 模式启动不弹 Connection Settings，自动连接后 header 显示 Online 即就绪。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  return errors;
}

/** 底部面板的「Plugins」页签（必须限定 `.bottom-panel`：设置模态框内也有同名页签）。 */
function bottomPluginsTab(page: Page) {
  return page.locator(".bottom-panel").getByRole("tab", { name: "Plugins" });
}

/** 安装示例插件（页面插件 产物）。 */
async function installExamplePanel(page: Page): Promise<void> {
  await installPluginFile(page, {
    filePath: pluginArtifact("example-panel", "manifest.json"),
    pluginName: PLUGIN_NAME,
  });
}

test("panel contribution renders after installation and disappears after uninstall", async ({
  page,
}) => {
  const errors = await openApp(page);

  // 无面板贡献时底部面板没有「Plugins」页签。
  await expect(bottomPluginsTab(page)).toHaveCount(0);

  await installExamplePanel(page);

  // 安装后底部面板出现「Plugins」页签。
  await expect(bottomPluginsTab(page)).toHaveCount(1);
  await bottomPluginsTab(page).click();

  const panels = page.locator('.bottom-panel [data-testid="plugin-panels"]');
  await expect(panels).toBeVisible();
  await expect(panels).toContainText(PLUGIN_NAME);
  await expect(panels.locator("iframe")).toHaveCount(0);
  await panels.getByRole("button", { name: PLUGIN_NAME }).click();
  const counter = panels.frameLocator("iframe").getByRole("button");
  await expect(counter).toHaveText("Clicks 0");
  await counter.click();
  await expect(counter).toHaveText("Clicks 1");
  // 默认 keep-alive，隐藏底栏再展开后同一实例仍保留内部状态。
  await page.getByRole("button", { name: "Hide panel" }).click();
  await expect(panels).toBeHidden();
  await page.getByRole("button", { name: "Expand panel" }).click();
  await expect(counter).toHaveText("Clicks 1");
  await openPluginsSection(page);
  const settings = page.getByTestId("plugin-settings");
  await settings.getByRole("button", { name: "Panel preferences" }).click();
  const preference = settings.frameLocator("iframe").getByRole("button");
  await expect(preference).toHaveText("Increment by 1");
  await preference.click();
  await expect(preference).toHaveText("Increment by 2");
  await closeSettings(page);
  await counter.click();
  await expect(counter).toHaveText("Clicks 3");
  // 卸载（Settings → Plugins → Uninstall → 确认）。
  const section = await openPluginsSection(page);
  const row = section
    .locator(".ant-listy-item")
    .filter({ hasText: PLUGIN_NAME });
  await row.getByRole("button", { name: "Uninstall", exact: true }).click();
  const confirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(section).not.toContainText(PLUGIN_NAME);
  await closeSettings(page);

  // 贡献回收 → 页签消失。
  await expect(bottomPluginsTab(page)).toHaveCount(0);

  expect(errors).toEqual([]);
});
