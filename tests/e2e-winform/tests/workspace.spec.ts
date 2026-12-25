import { expect, type Page } from "@playwright/test";
import { readFile, readdir, mkdir } from "node:fs/promises";
import path from "node:path";
import { addHoldingTable } from "@mamep2026/e2e-fixtures/register-menus";
import {
  copyWorkspaceToBackup,
  readApplicationStorage,
} from "@mamep2026/e2e-fixtures/storage-helpers";
import { dismissConnection, test } from "@mamep2026/e2e-fixtures/winform";
import { cell, closeSettings, edit, settings } from "../ui";

test("IndexedDB autosave restores the new table after closing and reopening the EXE", async ({
  app,
  host,
}) => {
  await dismissConnection(app);
  await addHoldingTable(app);
  const title = "HOLDING REGISTERS Sheet 2";
  await expect(
    app.locator(".register-table-tabs .ant-tabs-tab-active"),
  ).toContainText(title);
  await expect
    .poll(async () => (await readApplicationStorage(app)).workspace)
    .toMatchObject({
      schemaVersion: 0,
      sheets: expect.arrayContaining([
        expect.objectContaining({ name: title }),
      ]),
    });
  const next = await host.restart();
  await dismissConnection(next);
  await expect(
    next.locator(".register-table-tabs .ant-tabs-tab-active"),
  ).toContainText(title);
  await expect(next.locator(".ant-layout-sider")).toContainText(title);
});

test("recovery leaves the corrupt record intact until the backup is confirmed", async ({
  app,
}) => {
  await dismissConnection(app);
  await edit(app, "name", "SavedName");
  await expect
    .poll(async () =>
      JSON.stringify((await readApplicationStorage(app)).workspace),
    )
    .toContain("SavedName");
  await copyWorkspaceToBackup(app);
  const backup = (await readApplicationStorage(app))["workspace-backup"];
  await app.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("mamep2026", 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("kv", "readwrite");
          tx.objectStore("kv").put({ schemaVersion: "broken" }, "workspace");
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          db.close();
        };
      }),
  );
  await app.reload();
  await dismissConnection(app);
  const banner = app.getByTestId("recovery-banner");
  await expect(banner).toContainText(/Changes are not being saved|尚未保存/);
  const review = app.getByRole("button", { name: /^(Review recovery|查看恢复预览)$/ });
  await review.click();
  await app.getByRole("button", { name: /Cancel|取\s*消/ }).click();
  expect((await readApplicationStorage(app)).workspace).toEqual({
    schemaVersion: "broken",
  });
  await review.click();
  await app
    .getByRole("button", { name: /^(Restore this backup|恢复此备份)$/ })
    .click();
  await expect(banner).toContainText(/recovered from backup|已从备份恢复/);
  await expect(cell(app, "name")).toHaveText("SavedName");
  await expect
    .poll(async () => (await readApplicationStorage(app)).workspace)
    .toEqual(backup);
});

async function exportWorkspace(page: Page, profile: string) {
  const downloadPath = path.join(profile, "downloads");
  await mkdir(downloadPath);
  const session = await page.context().newCDPSession(page);
  await session.send("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath,
  });
  const modal = await settings(page, "Workspace");
  await modal
    .getByRole("button", { name: /^(Export Workspace|导出工作区)$/ })
    .click();
  const filePattern = /^mamep-workspace-.*-\d{8}-\d{6}\.json$/;
  await expect
    .poll(() => readdir(downloadPath))
    .toEqual([expect.stringMatching(filePattern)]);
  const [name] = await readdir(downloadPath);
  if (!name || !filePattern.test(name))
    throw new Error("Missing workspace download");
  const buffer = await readFile(path.join(downloadPath, name));
  await closeSettings(page);
  return { name, mimeType: "application/json", buffer };
}

test("exported JSON round-trips through preview, cancellation and confirmed import", async ({
  app,
  host,
}) => {
  await dismissConnection(app);
  await edit(app, "name", "ExportedName");
  const file = await exportWorkspace(app, host.profile);
  const workspace = JSON.parse(file.buffer.toString("utf8"));
  expect(workspace.schemaVersion).toBe(0);
  expect(workspace.sheets[0].rows[0].name).toBe("ExportedName");
  await edit(app, "name", "ChangedName");
  await settings(app, "Workspace");
  const upload = app.getByTestId("workspace-import-file");
  await upload.setInputFiles(file);
  const preview = app
    .getByRole("dialog")
    .filter({ hasText: /Format version|格式版本/ });
  await preview
    .getByRole("button", { name: /Cancel|取\s*消/ })
    .click();
  await expect(preview).toBeHidden();
  await expect(cell(app, "name")).toHaveText("ChangedName");
  await upload.setInputFiles(file);
  await preview
    .getByRole("button", { name: /^(Replace Workspace|替换工作区)$/, exact: true })
    .click();
  await expect(preview).toBeHidden();
  await closeSettings(app);
  await expect(cell(app, "name")).toHaveText("ExportedName");
});

test("invalid workspace JSON leaves edits in place", async ({ app }) => {
  await dismissConnection(app);
  await edit(app, "name", "KeepMe");
  await settings(app, "Workspace");
  await app.getByTestId("workspace-import-file").setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("{broken"),
  });
  await expect(app.getByText(/Import failed\.|导入失败。/)).toBeVisible();
  await closeSettings(app);
  await expect(cell(app, "name")).toHaveText("KeepMe");
});
