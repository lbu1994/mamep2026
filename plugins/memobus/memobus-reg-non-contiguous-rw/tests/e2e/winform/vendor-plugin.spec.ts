import { expect } from "@playwright/test";
import { dismissConnection, test } from "@mamep2026/e2e-fixtures/winform";
import { groupTablesByType } from "@mamep2026/e2e-fixtures/register-menus";
import path from "node:path";

test("Memobus table availability follows installation, disabling, enabling and removal", async ({
  app,
}) => {
  await dismissConnection(app);
  await groupTablesByType(app);
  const table = app.getByRole("button", {
    name: /^(Memobus registers · Non-Contiguous R\/W|Memobus寄存器 · 非连续读写)$/,
    exact: true,
  });
  await expect(table).toHaveCount(0);
  const open = async () => {
    await app
      .getByRole("button", { name: /^(Settings|设置)$/, exact: true })
      .click();
    await app
      .locator(".settings-modal")
      .getByRole("tab", { name: /^(Plugins|插件)$/ })
      .click();
  };
  const close = async () => {
    await app.locator(".settings-modal .ant-modal-close").click();
    await expect(app.locator(".settings-modal")).toBeHidden();
  };
  await open();
  await app
    .getByTestId("plugin-manifest-file-input")
    .setInputFiles(
      path.resolve(
        import.meta.dirname,
        "../../../release/memobus-reg-non-contiguous-rw.json",
      ),
    );
  await app
    .getByRole("button", {
      name: /^(Authorize same-process execution and install|授权同进程执行并安装)$/,
      exact: true,
    })
    .click();
  const row = app
    .getByTestId("plugin-manager")
    .locator(".ant-listy-item")
    .filter({ hasText: /Memobus Register Non-contiguous R\/W|Memobus寄存器/ });
  const toggle = row.getByRole("switch");
  await expect(toggle).toBeChecked();
  await close();
  await expect(table).toBeVisible();
  await open();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await close();
  await expect(table).toHaveCount(0);
  await open();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await close();
  await expect(table).toBeVisible();
  await open();
  await row
    .getByRole("button", { name: /Uninstall|卸\s*载/ })
    .click();
  await app
    .locator(".ant-modal-container")
    .filter({ hasText: /Uninstall this plugin\?|卸载此插件？/ })
    .getByRole("button", { name: /Uninstall|卸\s*载/ })
    .click();
  await expect(row).toHaveCount(0);
  await close();
  await expect(table).toHaveCount(0);
});
