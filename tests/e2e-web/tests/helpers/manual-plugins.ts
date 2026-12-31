import { waitForModalSettled } from "@mamep2026/e2e-fixtures/modal";
import { findPluginArtifact } from "@mamep2026/e2e-fixtures/plugin-projects";
/**
 * Helpers for manual plugin installation in E2E tests.
 *
 * Install `pnpm build:plugins` output from `plugins/<directory>/release/`
 * through Settings > Plugins > Install Plugin. Plugins that contribute
 * synchronous codecs, data types or address transforms require approval
 * for same-process execution in the installation dialog.
 *
 * Run `pnpm build:plugins` first; each plugin's `release/` is gitignored.
 * Grouped plugins may also be installed as `<group>/release/<group>-plugins.json`.
 */
import path from "node:path";
import { expect, type Page } from "@playwright/test";

/** 仓库根目录（本文件位于 tests/e2e-web/tests/helpers/，上跳四级）。 */
const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

/** Resolve build output by source directory while preserving the plugin ID. */
export function pluginArtifact(pluginId: string, fileName: string): string {
  return findPluginArtifact(REPO_ROOT, pluginId, fileName);
}

/** 打开 设置模态框的 Plugins 页签，返回插件管理区块定位器。 */
export async function openPluginsSection(page: Page) {
  const modal = page.locator(".settings-modal");
  if (!(await modal.isVisible())) {
    await page
      .getByRole("button", { name: "Settings", exact: true })
      .evaluate((el) => (el as HTMLElement).click());
  }
  await waitForModalSettled(modal);
  await modal.getByRole("tab", { name: "Plugins" }).click();
  const section = page.getByTestId("plugin-manager");
  await expect(section).toBeVisible();
  return section;
}

/** 关闭 设置模态框（离场动画期间点击会被遮罩吞掉，故等 wrapper 隐藏）。 */
export async function closeSettings(page: Page): Promise<void> {
  await page
    .locator(".settings-modal .ant-modal-close")
    .first()
    .evaluate((el) => (el as HTMLElement).click());
  await expect(
    page.locator(".settings-modal"),
  ).toBeHidden();
}

/** 等外层弹窗缩放结束后再点击内部按钮，避免鼠标落在移动中的遮罩上。 */
export async function waitForPluginInstallDialog(page: Page) {
  const modal = page.locator(".ant-modal").filter({ hasText: "Install this plugin?" });
  await waitForModalSettled(modal);
  const dialog = modal.locator(".ant-modal-container");
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * 安装插件文件（.json 清单 / .mjs 可执行 entry）。
 * `executionMode` 仅对 `.mjs` 生效：same-process = 断言确认框要求授权同进程执行。
 */
export async function installPluginFile(
  page: Page,
  options: {
    filePath: string;
    pluginName: string;
    executionMode?: "isolated" | "same-process";
  },
): Promise<void> {
  const section = await openPluginsSection(page);
  await section.getByRole("button", { name: "Install Plugin" }).click();
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await input.setInputFiles(options.filePath);

  const confirm = await waitForPluginInstallDialog(page);
  if (options.executionMode === "same-process") {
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
        options.executionMode === "same-process"
          ? "Authorize same-process execution and install"
          : "Install",
      exact: true,
    })
    .click();
  await expect(confirm).toBeHidden();
  await expect(section).toContainText(options.pluginName);
  await closeSettings(page);
}

/** Install `plugins/<directory>/release/<pluginId>.json`. */
export async function installExecutablePlugin(
  page: Page,
  options: {
    pluginId: string;
    pluginName: string;
    executionMode?: "isolated" | "same-process";
  },
): Promise<void> {
  await installPluginFile(page, {
    filePath: pluginArtifact(options.pluginId, `${options.pluginId}.json`),
    pluginName: options.pluginName,
    ...(options.executionMode !== undefined
      ? { executionMode: options.executionMode }
      : {}),
  });
}
