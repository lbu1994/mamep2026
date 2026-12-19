/**
 * 清理不受支持的插件记录 e2e（浏览器端，mockTransport=1）。
 * 覆盖：安装合法插件 → 注入一条 apiVersion 不兼容的坏记录 → reload 后
 * 「清理不受支持的插件」按钮启用且合法插件未加载 → 确认清理 →
 * 坏记录删除、合法插件自动恢复、按钮禁用 → 再次 reload 保持干净。
 */
import { expect, test } from "../helpers/test";
import { openPluginsSection } from "../helpers/manual-plugins";
import {
  corruptStoredPlugin,
  waitForStoredPlugin,
} from "@mamep2026/e2e-fixtures/storage-helpers";

const BASE_URL = "http://localhost:5173/?mockTransport=1";

const manifest = {
  id: "e2e-cleanup-keep",
  name: "E2E Keep Me",
  version: "1.0.0",
  apiVersion: "0.0",
  description: "A valid plugin kept across cleanup.",
  platform: { web: true, node: false },
  permissions: ["ui-contribution"],
  contributes: { panels: [] },
};

test("清理不受支持的插件后自动恢复合法插件", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });

  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });

  // 安装合法插件。
  const section = await openPluginsSection(page);
  await section.getByRole("button", { name: "Install Plugin" }).click();
  const input = page.locator('input[data-testid="plugin-manifest-file-input"]');
  await expect(input).toBeAttached();
  await input.setInputFiles({
    name: "plugin.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest,
      }),
      "utf8",
    ),
  });
  const installConfirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(installConfirm).toBeVisible();
  await installConfirm
    .getByRole("button", { name: "Install", exact: true })
    .click();
  await expect(installConfirm).toBeHidden();
  await expect(section).toContainText(manifest.name);
  await waitForStoredPlugin(page, manifest.id);

  const cleanupButton = section.getByRole("button", {
    name: "Clean up unsupported plugins",
  });
  await expect(cleanupButton).toBeDisabled();

  // 注入一条当前版本无法解析的记录并重启。
  await corruptStoredPlugin(page);
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });

  const reloaded = await openPluginsSection(page);
  const reloadedCleanup = reloaded.getByRole("button", {
    name: "Clean up unsupported plugins",
  });
  await expect(reloadedCleanup).toBeEnabled();
  // 整库解析失败：合法插件此时尚未加载。
  await expect(reloaded).not.toContainText(manifest.name);

  // 确认清理。
  await reloadedCleanup.click();
  const cleanupConfirm = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Clean up unsupported plugin records?" });
  await expect(cleanupConfirm).toBeVisible();
  await cleanupConfirm
    .getByRole("button", { name: "Clean up", exact: true })
    .click();
  await expect(cleanupConfirm).toBeHidden();

  // 合法插件自动恢复，按钮回到禁用。
  await expect(reloaded).toContainText(manifest.name);
  await expect(reloadedCleanup).toBeDisabled();

  // 再次重启仍保持干净。
  await page.reload();
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  const finalSection = await openPluginsSection(page);
  await expect(finalSection).toContainText(manifest.name);
  await expect(
    finalSection.getByRole("button", {
      name: "Clean up unsupported plugins",
    }),
  ).toBeDisabled();

  expect(errors).toEqual([]);
});
